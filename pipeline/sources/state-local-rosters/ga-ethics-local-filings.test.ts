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
  fetchGaPeachFileProofs,
  parseGaLocalFilingsCsv,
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

// Live PeachFile export shape: leading title line above the real CSV header,
// `Local Filing Office Name`, and `Document Type` (with no office/post column on most rows).
const LIVE_PEACHFILE_CSV = [
  'Georgia State Ethics Commission - Local Filings Public Grid Export',
  'Filer Name,Document Type,Local Filing Office Name,Date Received,Home Address,Email',
  'LaRhonda Patrick,PFDS,City of Warner Robbins Clerk,04/12/2026,123 Main St,mayor@example.org',
  'Keith Lauritsen,PFDS,City of Warner Robbins Clerk,03/15/2026,456 Oak St,council@example.org',
  'Keith Lauritsen,PFDS,City of Warner Robbins Clerk,05/20/2026,456 Oak St,council@example.org',
  'Candidate Challenger,DOI,City of Warner Robbins Clerk,02/01/2026,789 Pine St,challenger@example.org',
  'Candidate Challenger,PFDS,City of Warner Robbins Clerk,03/10/2026,789 Pine St,challenger@example.org',
  'Misty Pirkle,PFDS,City of Camilia City Clerk,04/05/2026,10 Elm St,misty@example.org',
  'Donald Durrence,PFDS,Tattnall County - Glennville City,06/01/2026,20 Maple St,don@example.org',
  'Sarah School,PFDS,City of Decatur Board of Education,04/18/2026,30 Cedar St,sarah@example.org',
  'Old Filer,PFDS,City of Decatur Clerk,04/10/2025,40 Birch St,old@example.org',
  'County Sheriff,PFDS,Bibb County Elections,04/10/2026,50 Ash St,sheriff@example.org',
  'City Clerk Staffer,PFDS,Decatur Housing Authority,04/10/2026,60 Walnut St,staff@example.org',
].join('\n');

const LEGACY_HEADER_GA_CSV = [
  'Filer Name,Document Name,Document Type Code,Local Filing Office,Office,Date Received,Home Address,Email',
  'LaRhonda Patrick,Personal Financial Disclosure Statement,PFDS,City of Warner Robbins Clerk,Mayor,04/12/2026,123 Main St,mayor@example.org',
  'Appointed Manager,Personal Financial Disclosure Statement,PFDS,City of Decatur Clerk,City Manager,04/10/2026,60 Walnut St,mgr@example.org',
].join('\n');

describe('Georgia Ethics Commission PeachFile local filings corroborator', () => {
  it('builds the exact LocalFilingsPublicGrid POST payload required by PeachFile', () => {
    const payload = buildGaLocalFilingsPayload();
    expect(payload['publicGridName']).toBe('LocalFilingsPublicGrid');
    expect(payload['type']).toBe('CSV');
    expect((payload['localFilingDetailsSearch'] as Record<string, unknown>)['sortBy']).toBe(
      'Date Received',
    );
  });

  it('skips leading title lines (and BOM/blank lines) above the real CSV header', () => {
    const withTitle = `\uFEFFLocal Filings Export\n\nFiler Name,Document Type,Local Filing Office Name,Date Received\nJane Doe,PFDS,City of Atlanta,04/01/2026`;
    const stripped = stripPeachFileTitleLine(withTitle);
    expect(stripped).toBe(
      'Filer Name,Document Type,Local Filing Office Name,Date Received\nJane Doe,PFDS,City of Atlanta,04/01/2026',
    );

    const withoutTitle =
      'Filer Name,Document Type,Local Filing Office Name,Date Received\nJane Doe,PFDS,City of Atlanta,04/01/2026';
    expect(stripPeachFileTitleLine(withoutTitle)).toBe(withoutTitle);

    expect(stripPeachFileTitleLine('Not a CSV header\nJust random prose')).toBeNull();
  });

  it('normalizes known clerk spelling aliases, inverted names, consolidated governments, and county-filed cities', () => {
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

  it('parses the title-line CSV via Local Filing Office Name, holds DOI filers, strips PII, and NEVER emits standalone seated rows', () => {
    const parsed = parseGaLocalFilingsCsv(LIVE_PEACHFILE_CSV, {
      sourceUrl: GA_PEACHFILE_PORTAL_URL,
      readOn: '2026-12-27',
      filingYear: 2026,
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;

    // CRITICAL CORROBORATION-ONLY GUARD: PeachFile NEVER emits standalone DirectoryRows!
    expect(parsed.rows).toEqual([]);

    expect(parsed.proofs.map((p) => [p.unitKind, p.unitName, p.filerName, p.receivedIso])).toEqual([
      ['city', 'Camilla', 'Misty Pirkle', '2026-04-05'],
      ['school_district', 'Decatur City Schools', 'Sarah School', '2026-04-18'],
      ['city', 'Glennville', 'Donald Durrence', '2026-06-01'],
      ['city', 'Warner Robins', 'Keith Lauritsen', '2026-05-20'],
      ['city', 'Warner Robins', 'LaRhonda Patrick', '2026-04-12'],
    ]);

    const serialized = JSON.stringify(parsed.proofs);
    expect(serialized).not.toContain('Candidate Challenger');
    expect(serialized).not.toContain('Old Filer');
    expect(serialized).not.toContain('County Sheriff');
    expect(serialized).not.toContain('City Clerk Staffer');
    expect(serialized).not.toContain('123 Main St');
    expect(serialized).not.toContain('mayor@example.org');
    expect(parsed.unread.some((line) => line.includes('Declaration of Intent'))).toBe(true);

    // Also still supports the legacy header without a title line, excluding appointed titles.
    const legacy = parseGaLocalFilingsCsv(LEGACY_HEADER_GA_CSV, {
      sourceUrl: GA_PEACHFILE_PORTAL_URL,
      readOn: '2026-12-27',
      filingYear: 2026,
    });
    expect(legacy?.rows).toEqual([]);
    expect(legacy?.proofs.map((p) => p.filerName)).toEqual(['LaRhonda Patrick']);
  });

  it('corroborateWithPeachFile confirms and dates existing GMA/local rows and NEVER seats a PeachFile-only person', () => {
    const parsed = parseGaLocalFilingsCsv(LIVE_PEACHFILE_CSV, {
      sourceUrl: GA_PEACHFILE_PORTAL_URL,
      readOn: '2026-12-27',
      filingYear: 2026,
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;

    // Empty input rows -> empty output rows (never seats alone!).
    expect(corroborateWithPeachFile([], parsed.proofs)).toEqual({ rows: [], corroborated: 0 });

    const gmaMayor = directoryRow({
      directory: 'ga-gma-cities',
      unit: { state: 'GA', name: 'Warner Robins', kind: 'city', county: 'Houston' },
      officeTitle: 'Mayor',
      bodyName: 'Office of the Mayor',
      holder: holderName('LaRhonda Patrick'),
      selection: 'elected',
      sourceUrl: 'https://www.gacities.com/gma-cities-districts/warner-robins/80508',
      quote: 'Warner Robins | Elected Officials | Mayor | LaRhonda Patrick',
      readOn: '2026-12-27',
      asOf: null,
    });
    const gmaUnmatched = directoryRow({
      directory: 'ga-gma-cities',
      unit: { state: 'GA', name: 'Warner Robins', kind: 'city', county: 'Houston' },
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      holder: holderName('Charlie Unfiled'),
      selection: 'elected',
      sourceUrl: 'https://www.gacities.com/gma-cities-districts/warner-robins/80508',
      quote: 'Warner Robins | Elected Officials | Councilmember | Charlie Unfiled',
      readOn: '2026-12-27',
      asOf: null,
    });

    const result = corroborateWithPeachFile([gmaMayor, gmaUnmatched], parsed.proofs);
    expect(result.corroborated).toBe(1);
    // Exact same row count: Keith Lauritsen, Misty Pirkle, Donald Durrence, and Candidate Challenger are NEVER seated!
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]?.holder?.full).toBe('LaRhonda Patrick');
    expect(result.rows[0]?.officeTitle).toBe('Mayor');
    expect(result.rows[0]?.asOf).toBe('2026-04-12');
    expect(result.rows[1]?.holder?.full).toBe('Charlie Unfiled');
    expect(result.rows[1]?.asOf).toBeNull();
  });

  it('POSTs strictly in memory with zero bucket writes and NEVER seats standalone rows via readGaEthicsLocalFilings', async () => {
    const bucket = createMemoryBucket();
    const fetcher = streamFetcher(bucket, { body: LIVE_PEACHFILE_CSV });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-27T12:00:00Z') });

    // Standalone read MUST return zero rows so PeachFile never seats anyone alone.
    const standalone = await readGaEthicsLocalFilings(ctx, { filingYear: 2026 });
    expect(standalone.kind).toBe('ok');
    if (standalone.kind !== 'ok') return;

    expect(standalone.directory).toBe(GA_ETHICS_LOCAL_FILINGS.key);
    expect(standalone.rows).toEqual([]);
    expect(standalone.counts.documents).toBe(1);
    expect(fetcher.streamRequests).toHaveLength(1);
    expect(fetcher.streamRequests[0]?.url).toBe(GA_PEACHFILE_LOCAL_GRID_URL);
    expect(fetcher.streamRequests[0]?.method).toBe('POST');
    expect(fetcher.streamRequests[0]?.transientStream).toBe(true);

    // Proof fetch returns the 5 valid dated proofs cleanly.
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
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-27T12:00:00Z') });
    const result = await readGaEthicsLocalFilings(ctx, { filingYear: 2026 });
    expect(result.kind).toBe('refused');
  });

  it('keeps 2026 proofs on Jan 1 rollover until 2027 reaches at least 80% as many filers', async () => {
    const sparse2027Csv = [
      LIVE_PEACHFILE_CSV,
      'Early Filer,PFDS,City of Warner Robbins Clerk,01/02/2027,123 Main St,early@example.org',
    ].join('\n');
    const bucket1 = createMemoryBucket();
    const ctxSparse = fixtureContext({
      bucket: bucket1,
      fetcher: streamFetcher(bucket1, { body: sparse2027Csv }),
      now: new Date('2027-01-02T12:00:00Z'),
    });
    // 1 filer in 2027 vs 5 filers in 2026 (20% < 80%) -> keeps 2026 proofs.
    const keptPrior = await fetchGaPeachFileProofs(ctxSparse);
    expect(keptPrior.kind).toBe('ok');
    if (keptPrior.kind !== 'ok') return;
    expect(keptPrior.filingYear).toBe(2026);
    expect(keptPrior.proofs).toHaveLength(5);
    expect(keptPrior.proofs.every((p) => p.receivedIso.startsWith('2026-'))).toBe(true);

    const populated2027Csv = [
      LIVE_PEACHFILE_CSV,
      'LaRhonda Patrick,PFDS,City of Warner Robbins Clerk,04/12/2027,123 Main St,mayor@example.org',
      'Keith Lauritsen,PFDS,City of Warner Robbins Clerk,03/15/2027,456 Oak St,council@example.org',
      'Misty Pirkle,PFDS,City of Camilia City Clerk,04/05/2027,10 Elm St,misty@example.org',
      'Donald Durrence,PFDS,Tattnall County - Glennville City,04/01/2027,20 Maple St,don@example.org',
    ].join('\n');
    const bucket2 = createMemoryBucket();
    const ctxPopulated = fixtureContext({
      bucket: bucket2,
      fetcher: streamFetcher(bucket2, { body: populated2027Csv }),
      now: new Date('2027-04-20T12:00:00Z'),
    });
    // 4 filers in 2027 vs 5 filers in 2026 (80% >= 80%) -> switches to 2027 proofs.
    const rolledOver = await fetchGaPeachFileProofs(ctxPopulated);
    expect(rolledOver.kind).toBe('ok');
    if (rolledOver.kind !== 'ok') return;
    expect(rolledOver.filingYear).toBe(2027);
    expect(rolledOver.proofs).toHaveLength(4);
    expect(rolledOver.proofs.every((p) => p.receivedIso.startsWith('2027-'))).toBe(true);
  });
});
