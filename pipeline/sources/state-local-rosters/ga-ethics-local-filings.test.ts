import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  GA_ETHICS_LOCAL_FILINGS,
  GA_PEACHFILE_LOCAL_GRID_URL,
  GA_PEACHFILE_PORTAL_URL,
  buildGaLocalFilingsPayload,
  corroborateWithPeachFile,
  detectGaNewOfficerSignals,
  extractGaDocumentStatementYear,
  fetchGaPeachFileProofs,
  gaPublicFilerSignalKey,
  isPriorYearLateStatement,
  normalizeGaUnitKey,
  parseGaLocalFilingsCsv,
  parseGaPublicFilerList,
  readGaEthicsLocalFilings,
  resolveGaLocalFilingOffice,
  stripPeachFileTitleLine,
} from './ga-ethics-local-filings.ts';
import { directoryRow, holderName } from './types.ts';

function streamFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  response: { readonly body: string } | 'challenge',
): Fetcher & { readonly streamRequests: FetchRequest[] } {
  const base = fakeFetcher(bucket, {});
  const streamRequests: FetchRequest[] = [];
  return {
    ...base,
    streamRequests,
    async stream(req, consumer) {
      streamRequests.push(req);
      if (response === 'challenge') return { kind: 'challenge', status: 403 };
      const bytes = new TextEncoder().encode(response.body);
      const result = await consumer(Readable.from([bytes]), {
        status: 200,
        contentType: 'text/csv',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: bytes.byteLength,
        aborted: result === 'abort',
      };
    },
  };
}

// Live PeachFile export shape with made-up test names, made-up addresses, and example.invalid emails.
const LIVE_PEACHFILE_CSV = [
  'Georgia State Ethics Commission - Local Filings Public Grid Export',
  'Filer Name,Document Type,Document Name,Local Filing Office Name,Date Received,Home Address,Mailing Street,Phone,Email',
  'Maya Alvarez,PFDS,2025 Personal Financial Disclosure Statement,City of Warner Robbins Clerk,04/12/2026,123 Main St,123 Main St,555-0101,maya@example.invalid',
  'Caleb Brooks,PFDS,2025 Personal Financial Disclosure Statement,City of Warner Robbins Clerk,03/15/2026,123 Main St,123 Main St,555-0102,caleb@example.invalid',
  'Caleb Brooks,PFDS,2025 Personal Financial Disclosure Statement,City of Warner Robbins Clerk,05/20/2026,123 Main St,123 Main St,555-0102,caleb@example.invalid',
  'Candidate Challenger,DOI,2026 Declaration of Intent,City of Warner Robbins Clerk,02/01/2026,123 Main St,,555-0103,cand@example.invalid',
  'Candidate Challenger,PFDS,2026 Personal Financial Disclosure Statement,City of Warner Robbins Clerk,03/10/2026,123 Main St,,555-0103,cand@example.invalid',
  'August Candidate,PFDS,2026 Personal Financial Disclosure Statement,City of Warner Robbins Clerk,08/14/2026,123 Main St,,555-0104,aug@example.invalid',
  'Gavin Prior,PFDS,2024 Personal Financial Disclosure Statement,City of East Point Clerk,03/22/2026,123 Main St,,555-0105,prior@example.invalid',
  'Nora Diaz,PFDS,2025 Personal Financial Disclosure Statement,City of Camilia City Clerk,04/05/2026,123 Main St,,555-0106,nora@example.invalid',
  'Owen Ellis,PFDS,2025 Personal Financial Disclosure Statement,Tattnall County - Glennville City,06/01/2026,123 Main St,,555-0107,owen@example.invalid',
  'Sarah School,PFDS,2025 Personal Financial Disclosure Statement,City of Decatur Board of Education,04/18/2026,123 Main St,,555-0108,sarah@example.invalid',
  'Old Filer,PFDS,2024 Personal Financial Disclosure Statement,City of Decatur Clerk,04/10/2025,123 Main St,,555-0109,old@example.invalid',
  'County Sheriff,PFDS,2025 Personal Financial Disclosure Statement,Bibb County Elections,04/10/2026,123 Main St,,555-0110,sheriff@example.invalid',
  'Authority Staffer,PFDS,2025 Personal Financial Disclosure Statement,Decatur Housing Authority,04/10/2026,123 Main St,,555-0111,staff@example.invalid',
].join('\n');

const LEGACY_HEADER_GA_CSV = [
  'Filer Name,Document Name,Document Type Code,Local Filing Office,Office,Date Received,Home Address,Email',
  'Maya Alvarez,2025 Personal Financial Disclosure Statement,DTPFDS,City of Warner Robbins Clerk,Mayor,04/12/2026,123 Main St,maya@example.invalid',
  'Appointed Manager,2025 Personal Financial Disclosure Statement,DTPFDS,City of Decatur Clerk,City Manager,04/10/2026,123 Main St,mgr@example.invalid',
].join('\n');

describe('Georgia Ethics Commission PeachFile local filings adapter', () => {
  it('queries with documentTypeCode DTPFDS in the LocalFilingsPublicGrid POST payload', () => {
    const payload = buildGaLocalFilingsPayload();
    expect(payload['publicGridName']).toBe('LocalFilingsPublicGrid');
    expect(payload['type']).toBe('CSV');
    const search = payload['localFilingDetailsSearch'] as Record<string, unknown>;
    expect(search['sortBy']).toBe('Date Received');
    expect(search['documentTypeCode']).toBe('DTPFDS');
  });

  it('skips leading title lines (and BOM/blank lines) above the real CSV header', () => {
    const withTitle = `\uFEFFLocal Filings Export\n\nFiler Name,Document Type,Local Filing Office Name,Date Received\nJane Doe,PFDS,City of Atlanta,04/01/2026`;
    const stripped = stripPeachFileTitleLine(withTitle);
    expect(stripped).toBe(
      'Filer Name,Document Type,Local Filing Office Name,Date Received\nJane Doe,PFDS,City of Atlanta,04/01/2026',
    );
    expect(stripPeachFileTitleLine('Not a CSV header\nJust random prose')).toBeNull();
  });

  it('reads the statement year from the document name so prior-year late forms never seat former members', () => {
    expect(
      extractGaDocumentStatementYear('2024 Personal Financial Disclosure Statement', 'PFDS'),
    ).toBe(2024);
    expect(extractGaDocumentStatementYear('2025 PFDS Annual', 'DTPFDS')).toBe(2025);
    expect(
      extractGaDocumentStatementYear('Personal Financial Disclosure Statement', 'PFDS'),
    ).toBeNull();
    // A 2024 form filed late in 2026 (e.g. East Point) is rejected; 2025 and 2026 forms filed in 2026 are valid.
    expect(isPriorYearLateStatement(2024, 2026)).toBe(true);
    expect(isPriorYearLateStatement(2025, 2026)).toBe(false);
    expect(isPriorYearLateStatement(2026, 2026)).toBe(false);
    expect(isPriorYearLateStatement(null, 2026)).toBe(false);
  });

  it('normalizes clerk spelling aliases, consolidated governments, and county-filed cities', () => {
    expect(resolveGaLocalFilingOffice('City of Warner Robbins Clerk')?.unitName).toBe(
      'Warner Robins',
    );
    expect(resolveGaLocalFilingOffice('City of Camilia')?.unitName).toBe('Camilla');
    expect(resolveGaLocalFilingOffice('City of East Elijay Clerk')?.unitName).toBe('East Ellijay');
    expect(resolveGaLocalFilingOffice('Savannah, City of')?.unitName).toBe('Savannah');
    expect(resolveGaLocalFilingOffice('Tattnall County - Glennville')?.unitName).toBe('Glennville');
    expect(resolveGaLocalFilingOffice('Columbus Consolidated Government')?.unitName).toBe(
      'Columbus',
    );
    expect(resolveGaLocalFilingOffice('Unified Government of Athens-Clarke County')?.unitName).toBe(
      'Athens-Clarke County',
    );
    expect(resolveGaLocalFilingOffice('Bibb County Elections')).toBeNull();
    expect(resolveGaLocalFilingOffice('Decatur Housing Authority')).toBeNull();
    expect(resolveGaLocalFilingOffice('City of Decatur Clerk', 'City Manager')).toBeNull();
  });

  it('seats Jan-Jul municipal filers with no invented ward/post, rejects Aug-Dec and prior-year forms, and strips all addresses/phones/emails', () => {
    const parsed = parseGaLocalFilingsCsv(LIVE_PEACHFILE_CSV, {
      sourceUrl: GA_PEACHFILE_PORTAL_URL,
      readOn: '2026-12-29',
      filingYear: 2026,
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;

    // Seated municipal rows: Warner Robins (2), Camilla (1), Glennville (1).
    // Excludes: Candidate Challenger (DOI), August Candidate (Aug filing), Former Member (2024 form in 2026),
    // Old Filer (2025 receipt), County Sheriff, Authority Staffer, and Decatur Board of Education (school).
    expect(
      parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full, r.asOf]),
    ).toEqual([
      ['Camilla', 'Council Member', null, 'Nora Diaz', '2026-04-05'],
      ['Glennville', 'Council Member', null, 'Owen Ellis', '2026-06-01'],
      ['Warner Robins', 'Council Member', null, 'Caleb Brooks', '2026-05-20'],
      ['Warner Robins', 'Council Member', null, 'Maya Alvarez', '2026-04-12'],
    ]);

    const serialized = JSON.stringify({ rows: parsed.rows, proofs: parsed.proofs });
    expect(serialized).not.toContain('Candidate Challenger');
    expect(serialized).not.toContain('August Candidate');
    expect(serialized).not.toContain('Gavin Prior');
    expect(serialized).not.toContain('Old Filer');
    expect(serialized).not.toContain('123 Main St');
    expect(serialized).not.toContain('555-0101');
    expect(serialized).not.toContain('example.invalid');
    expect(parsed.unread.some((line) => line.includes('Declaration of Intent'))).toBe(true);
    expect(parsed.unread.some((line) => line.includes('post-July filing'))).toBe(true);
    expect(parsed.unread.some((line) => line.includes('prior-year statement'))).toBe(true);

    // Legacy DTPFDS header preserves printed Mayor office title while dropping City Manager.
    const legacy = parseGaLocalFilingsCsv(LEGACY_HEADER_GA_CSV, {
      sourceUrl: GA_PEACHFILE_PORTAL_URL,
      readOn: '2026-12-29',
      filingYear: 2026,
    });
    expect(legacy?.rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Warner Robins', 'Mayor', null, 'Maya Alvarez'],
    ]);
  });

  it('holds over-count cities whose Jan-Jul filer count exceeds council + mayor seat capacity', () => {
    const csv = [
      'Filer Name,Document Type,Document Name,Local Filing Office Name,Date Received,Home Address',
      'Alice Reed,PFDS,2025 PFDS,City of Overfull Clerk,02/10/2026,123 Main St',
      'Brian Cole,PFDS,2025 PFDS,City of Overfull Clerk,02/12/2026,123 Main St',
      'Carla Park,PFDS,2025 PFDS,City of Overfull Clerk,02/15/2026,123 Main St',
      'David Shaw,PFDS,2025 PFDS,City of Overfull Clerk,02/18/2026,123 Main St',
      'Elena Ortiz,PFDS,2025 PFDS,City of ExactFit Clerk,03/01/2026,123 Main St',
      'Frank Meyer,PFDS,2025 PFDS,City of ExactFit Clerk,03/02/2026,123 Main St',
    ].join('\n');

    const parsed = parseGaLocalFilingsCsv(csv, {
      sourceUrl: GA_PEACHFILE_PORTAL_URL,
      readOn: '2026-12-29',
      filingYear: 2026,
      seatLimitsByCity: new Map([
        [normalizeGaUnitKey('Overfull'), 3],
        [normalizeGaUnitKey('ExactFit'), 2],
      ]),
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;

    expect(parsed.heldOverCountCities).toEqual(['Overfull']);
    expect(parsed.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Exactfit', 'Elena Ortiz'],
      ['Exactfit', 'Frank Meyer'],
    ]);
    expect(parsed.unread.some((u) => u.includes('held over-count city'))).toBe(true);
  });

  it('corroborateWithPeachFile confirms and dates existing rows without adding extra seats', () => {
    const parsed = parseGaLocalFilingsCsv(LIVE_PEACHFILE_CSV, {
      sourceUrl: GA_PEACHFILE_PORTAL_URL,
      readOn: '2026-12-29',
      filingYear: 2026,
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;

    expect(corroborateWithPeachFile([], parsed.proofs)).toEqual({ rows: [], corroborated: 0 });

    const existingMayor = directoryRow({
      directory: 'ga-gma-cities',
      unit: { state: 'GA', name: 'Warner Robins', kind: 'city', county: 'Houston' },
      officeTitle: 'Mayor',
      bodyName: 'Office of the Mayor',
      holder: holderName('Maya Alvarez'),
      selection: 'elected',
      sourceUrl: 'https://www.gacities.com/gma-cities-districts/warner-robins/80508',
      quote: 'Warner Robins | Elected Officials | Mayor | Maya Alvarez',
      readOn: '2026-12-29',
      asOf: null,
    });
    const unmatched = directoryRow({
      directory: 'ga-gma-cities',
      unit: { state: 'GA', name: 'Warner Robins', kind: 'city', county: 'Houston' },
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      holder: holderName('Charlie Unfiled'),
      selection: 'elected',
      sourceUrl: 'https://www.gacities.com/gma-cities-districts/warner-robins/80508',
      quote: 'Warner Robins | Elected Officials | Councilmember | Charlie Unfiled',
      readOn: '2026-12-29',
      asOf: null,
    });

    const result = corroborateWithPeachFile([existingMayor, unmatched], parsed.proofs);
    expect(result.corroborated).toBe(1);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]?.asOf).toBe('2026-04-12');
    expect(result.rows[1]?.asOf).toBeNull();
  });

  it('parses the 2027+ nightly public filer list and raises early-warning signals for new active incumbents', () => {
    const publicFilerCsv = [
      'Name,Office,Place,District,Next Election,Incumbent,Street Address,Phone,Email',
      'Hannah Stone,City Council,City of Valdosta,District 3,2027,Yes,123 Main St,555-0120,hannah@example.invalid',
      'Lucas Grant,Mayor,City of Valdosta,,2027,true,123 Main St,555-0121,lucas@example.invalid',
      'Past Officer,City Council,City of Valdosta,District 1,2025,Yes,123 Main St,555-0122,past@example.invalid',
      'New Challenger,City Council,City of Valdosta,District 2,2027,No,123 Main St,555-0123,chal@example.invalid',
      'Appointed Staff,City Manager,City of Valdosta,,2027,Yes,123 Main St,555-0124,staff@example.invalid',
    ].join('\n');

    const entries = parseGaPublicFilerList(publicFilerCsv, {
      readOn: '2027-01-05',
      currentYear: 2027,
    });
    expect(
      entries.map((e) => [e.filerName, e.office, e.district, e.incumbent, e.pastNextVote]),
    ).toEqual([
      ['Past Officer', 'City Council', 'District 1', true, true],
      ['New Challenger', 'City Council', 'District 2', false, false],
      ['Hannah Stone', 'City Council', 'District 3', true, false],
      ['Lucas Grant', 'Mayor', null, true, false],
    ]);

    const serialized = JSON.stringify(entries);
    expect(serialized).not.toContain('123 Main St');
    expect(serialized).not.toContain('555-0120');
    expect(serialized).not.toContain('example.invalid');

    const lucas = entries.find((e) => e.filerName === 'Lucas Grant');
    if (!lucas) throw new Error('missing Lucas Grant entry');
    const priorKeys = new Set([gaPublicFilerSignalKey(lucas)]);
    const signals = detectGaNewOfficerSignals(entries, priorKeys, '2027-01-05');
    // Only Hannah Stone is a newly observed active incumbent (Lucas was already known, Past Officer is expired, New Challenger is not incumbent).
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({
      place: 'City of Valdosta',
      office: 'City Council',
      district: 'District 3',
      nextVoteYear: 2027,
      incumbent: true,
      observedOn: '2027-01-05',
    });
  });

  it('POSTs strictly in memory with DTPFDS payload and emits seated municipal rows via readGaEthicsLocalFilings', async () => {
    const bucket = createMemoryBucket();
    const fetcher = streamFetcher(bucket, { body: LIVE_PEACHFILE_CSV });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-29T12:00:00Z') });

    const standalone = await readGaEthicsLocalFilings(ctx, { filingYear: 2026 });
    expect(standalone.kind).toBe('ok');
    if (standalone.kind !== 'ok') return;

    expect(standalone.directory).toBe(GA_ETHICS_LOCAL_FILINGS.key);
    expect(standalone.rows).toHaveLength(4);
    expect(standalone.counts.documents).toBe(1);
    expect(fetcher.streamRequests).toHaveLength(1);
    expect(fetcher.streamRequests[0]?.url).toBe(GA_PEACHFILE_LOCAL_GRID_URL);
    expect(fetcher.streamRequests[0]?.method).toBe('POST');
    expect(fetcher.streamRequests[0]?.transientStream).toBe(true);

    const proofsRes = await fetchGaPeachFileProofs(ctx, { filingYear: 2026 });
    expect(proofsRes.kind).toBe('ok');
    if (proofsRes.kind !== 'ok') return;
    expect(proofsRes.proofs).toHaveLength(5);

    const keys: string[] = [];
    for await (const entry of bucket.list('')) keys.push(entry.key);
    expect(keys).toEqual([]);
  });

  it('returns refused on challenge response', async () => {
    const bucket = createMemoryBucket();
    const fetcher = streamFetcher(bucket, 'challenge');
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-29T12:00:00Z') });
    const result = await readGaEthicsLocalFilings(ctx, { filingYear: 2026 });
    expect(result.kind).toBe('refused');
  });

  it('keeps 2026 filings on Jan 1 rollover until 2027 reaches at least 80% as many filers', async () => {
    const sparse2027Csv = [
      LIVE_PEACHFILE_CSV,
      'Early Filer,PFDS,2026 PFDS,City of Warner Robbins Clerk,01/02/2027,123 Main St,,555-0130,early@example.invalid',
    ].join('\n');
    const bucket1 = createMemoryBucket();
    const ctxSparse = fixtureContext({
      bucket: bucket1,
      fetcher: streamFetcher(bucket1, { body: sparse2027Csv }),
      now: new Date('2027-01-02T12:00:00Z'),
    });
    const keptPrior = await fetchGaPeachFileProofs(ctxSparse);
    expect(keptPrior.kind).toBe('ok');
    if (keptPrior.kind !== 'ok') return;
    expect(keptPrior.filingYear).toBe(2026);
    expect(keptPrior.proofs).toHaveLength(5);

    const populated2027Csv = [
      LIVE_PEACHFILE_CSV,
      'Maya Alvarez,PFDS,2026 PFDS,City of Warner Robbins Clerk,04/12/2027,123 Main St,,555-0131,maya@example.invalid',
      'Caleb Brooks,PFDS,2026 PFDS,City of Warner Robbins Clerk,03/15/2027,123 Main St,,555-0132,caleb@example.invalid',
      'Nora Diaz,PFDS,2026 PFDS,City of Camilia City Clerk,04/05/2027,123 Main St,,555-0133,nora@example.invalid',
      'Owen Ellis,PFDS,2026 PFDS,Tattnall County - Glennville City,04/01/2027,123 Main St,,555-0134,owen@example.invalid',
    ].join('\n');
    const bucket2 = createMemoryBucket();
    const ctxPopulated = fixtureContext({
      bucket: bucket2,
      fetcher: streamFetcher(bucket2, { body: populated2027Csv }),
      now: new Date('2027-04-20T12:00:00Z'),
    });
    const rolledOver = await fetchGaPeachFileProofs(ctxPopulated);
    expect(rolledOver.kind).toBe('ok');
    if (rolledOver.kind !== 'ok') return;
    expect(rolledOver.filingYear).toBe(2027);
    expect(rolledOver.proofs).toHaveLength(4);
    expect(rolledOver.rows).toHaveLength(4);
  });
});
