import { Readable } from 'node:stream';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../../lib/fetch/types.ts';
import { writeXlsx } from '../../../lib/xlsx.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { fixtureContext } from '../../../templates/__fixtures__/zz-fake-fetcher.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  NV_WASHOE_ARCHIVE_URL,
  NV_WASHOE_SOURCE_ID,
  NV_WASHOE_STATE,
  classifyWashoeInPrimary,
  classifyWashoeParty,
  createNvWashoe,
  discoverWashoeWorkbookUrl,
  excelSerialToIsoDate,
  nvWashoe,
  parseNvWashoe,
  parseWashoeWorkbookRows,
  sanitizeWashoeWorkbook,
} from './adapter.ts';

function buildParseContext(): ParseContext {
  return {
    state: 'NV',
    today: '2026-04-01',
    checkedAt: '2026-04-01T12:00:00.000Z',
    jurisdictions: [
      { key: 'state:NV', name: 'Nevada', kind: 'state', parentKey: null },
      { key: 'tiger:county:32031', name: 'Washoe County', kind: 'county', parentKey: 'state:NV' },
      { key: 'tiger:place:3260600', name: 'Reno', kind: 'city', parentKey: 'state:NV' },
      { key: 'tiger:place:3268400', name: 'Sparks', kind: 'city', parentKey: 'state:NV' },
    ],
    districts: [],
    offices: [
      {
        slug: 'nv-governor',
        title: 'Governor',
        officeTypeId: 'governor',
        jurisdictionKey: 'state:NV',
        districtKey: 'state:NV',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'nv-washoe-county-commission-district-2',
        title: 'County Commission District 2',
        officeTypeId: 'county-commission',
        jurisdictionKey: 'tiger:county:32031',
        districtKey: 'washoe:d2',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'nv-reno-city-council-ward-1',
        title: 'City Council Ward 1',
        officeTypeId: 'city-council',
        jurisdictionKey: 'tiger:place:3260600',
        districtKey: 'reno:w1',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'nv-sparks-mayor',
        title: 'Mayor',
        officeTypeId: 'mayor',
        jurisdictionKey: 'tiger:place:3268400',
        districtKey: 'tiger:place:3268400',
        seats: 1,
        placeholder: false,
      },
    ],
    elections: [],
    tracks: [],
    officeholders: [],
  };
}

function fakeStreamFetcher(responses: Readonly<Record<string, Uint8Array | string>>): Fetcher {
  const stream: Fetcher['stream'] = async (req: FetchRequest, consume) => {
    const payload = responses[req.url];
    if (payload === undefined) {
      return { kind: 'error', status: 404, reason: 'http_status' };
    }
    const buf = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload);
    const outcome = await consume(Readable.from([buf]), {
      status: 200,
      contentType: req.url.endsWith('.xlsx')
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : 'text/html',
      etag: null,
      lastModified: null,
      contentRange: null,
      contentLength: buf.byteLength,
    });
    return {
      kind: 'streamed',
      status: 200,
      finalUrl: req.url,
      bytes: buf.byteLength,
      aborted: outcome === 'abort',
    };
  };
  return { stream } as unknown as Fetcher;
}

describe('nv-washoe filing adapter (CR-30)', () => {
  it('exports adapter metadata with id nv-washoe and coversLocalOffices=true', () => {
    expect(nvWashoe.id).toBe(NV_WASHOE_SOURCE_ID);
    expect(nvWashoe.state).toBe(NV_WASHOE_STATE);
    expect(nvWashoe.class).toBe('single_file');
    expect(nvWashoe.conditional).toBe(false);
    expect(nvWashoe.coversLocalOffices).toBe(true);
  });

  it('discovers the .xlsx candidate workbook from Washoe archive HTML and rejects off-host links', () => {
    const html = `
      <html><body>
        <a href="https://evil.example.com/Washoe%20County%202026%20Candidates.xlsx">Off host</a>
        <a href="/voters/files/Washoe%20County%202026%20Candidates.xlsx">2026 Candidate List (Excel)</a>
        <a href="/voters/files/sample-ballot.pdf">Sample Ballot</a>
      </body></html>
    `;
    expect(discoverWashoeWorkbookUrl(html, NV_WASHOE_ARCHIVE_URL)).toBe(
      'https://www.washoecounty.gov/voters/files/Washoe%20County%202026%20Candidates.xlsx',
    );

    const offHostOnly = `
      <html><body>
        <a href="https://cdn.otherhost.org/candidates.xlsx">External</a>
        <a href="http://www.washoecounty.gov/voters/files/candidates.xlsx">Insecure</a>
      </body></html>
    `;
    expect(discoverWashoeWorkbookUrl(offHostOnly, NV_WASHOE_ARCHIVE_URL)).toBeNull();
  });

  it('converts Excel 1900 serial dates accurately including leap-year offset and rejects serial 60', () => {
    // 46027 -> 2026-01-05, 46094 -> 2026-03-13
    expect(excelSerialToIsoDate('46027')).toBe('2026-01-05');
    expect(excelSerialToIsoDate('46094')).toBe('2026-03-13');
    expect(excelSerialToIsoDate('1')).toBe('1900-01-01');
    expect(excelSerialToIsoDate('59')).toBe('1900-02-28');
    expect(excelSerialToIsoDate('60')).toBeNull();
    expect(excelSerialToIsoDate('61')).toBe('1900-03-01');
    expect(excelSerialToIsoDate('3/13/2026')).toBe('2026-03-13');
    expect(excelSerialToIsoDate('2026-01-05')).toBe('2026-01-05');
  });

  it('separates office-level Nonpartisan from candidate-level No Political Party and preserves In Primary tri-state', () => {
    expect(classifyWashoeParty('Nonpartisan')).toEqual({
      party: 'nonpartisan',
      rawParty: 'Nonpartisan',
      officeNonpartisan: true,
    });
    expect(classifyWashoeParty('No Political Party')).toEqual({
      party: 'independent',
      rawParty: 'No Political Party',
      officeNonpartisan: false,
    });
    expect(classifyWashoeInPrimary('YES')).toMatchObject({
      inPrimary: 'yes',
      status: 'on_ballot',
      heldForElectionEvidence: false,
    });
    expect(classifyWashoeInPrimary('NO')).toMatchObject({
      inPrimary: 'no',
      status: 'filed',
      heldForElectionEvidence: false,
    });
    expect(classifyWashoeInPrimary('Elected')).toMatchObject({
      inPrimary: 'elected',
      status: 'unopposed',
      heldForElectionEvidence: true,
    });
  });

  it('reads row 3 headers, strips forbidden contact columns, preserves filingAuthority, separates Nonpartisan vs NPP, and deduplicates cleanly', async () => {
    const workbook = await writeXlsx([
      {
        name: 'Candidates 2026',
        rows: [
          ['Washoe County 2026 Primary Election Candidates'],
          ['Updated March 13, 2026'],
          [
            'Filing Authority',
            'Office',
            'Position',
            'Candidate Name',
            'Party',
            'Date Filed',
            'In Primary',
            'Phone',
            'Email',
            'Mailing Address',
          ],
          [
            'State',
            'Governor',
            null,
            'Alice Rivera',
            'Democratic',
            46027,
            'YES',
            '555-010-1111',
            'alice@example.invalid',
            '100 Private Ln, Reno NV 89501',
          ],
          [
            'County',
            'County Commission',
            'District 2',
            'Devon Carter',
            'No Political Party',
            46040,
            'NO',
            '555-010-2222',
            'devon@example.invalid',
            '200 Hidden Rd, Reno NV 89502',
          ],
          [
            'City of Reno',
            'City Council',
            'Ward 1',
            'Jordan Patel',
            'Nonpartisan',
            46080,
            'YES',
            '555-010-3333',
            'jordan@example.invalid',
            '300 Secret St, Reno NV 89503',
          ],
          [
            'City of Sparks',
            'Mayor',
            null,
            'Morgan Ellis',
            'Nonpartisan',
            46094,
            'Elected',
            '555-010-4444',
            'morgan@example.invalid',
            '400 Quiet Ave, Sparks NV 89431',
          ],
          // Exact duplicate of Alice Rivera filing -> deduplicated cleanly
          [
            'State',
            'Governor',
            null,
            'Alice Rivera',
            'Democratic',
            46027,
            'YES',
            '555-010-1111',
            'alice@example.invalid',
            '100 Private Ln, Reno NV 89501',
          ],
        ],
      },
    ]);

    const parsedRows = parseWashoeWorkbookRows(workbook);
    expect(parsedRows.errors).toBe(0);
    expect(parsedRows.skippedDuplicates).toBe(1);
    expect(parsedRows.rows).toHaveLength(4);

    const alice = parsedRows.rows.find((r) => r.candidateName === 'Alice Rivera');
    expect(alice).toMatchObject({
      filingAuthority: 'State',
      office: 'Governor',
      party: 'democratic',
      officeNonpartisan: false,
      filedOn: '2026-01-05',
      inPrimary: 'yes',
      status: 'on_ballot',
      heldForElectionEvidence: false,
    });

    const devon = parsedRows.rows.find((r) => r.candidateName === 'Devon Carter');
    expect(devon).toMatchObject({
      filingAuthority: 'County',
      office: 'County Commission',
      position: 'District 2',
      party: 'independent',
      rawParty: 'No Political Party',
      officeNonpartisan: false,
      inPrimary: 'no',
      status: 'filed',
      heldForElectionEvidence: false,
    });

    const jordan = parsedRows.rows.find((r) => r.candidateName === 'Jordan Patel');
    expect(jordan).toMatchObject({
      filingAuthority: 'City of Reno',
      office: 'City Council',
      position: 'Ward 1',
      party: 'nonpartisan',
      rawParty: 'Nonpartisan',
      officeNonpartisan: true,
      inPrimary: 'yes',
      status: 'on_ballot',
    });

    const morgan = parsedRows.rows.find((r) => r.candidateName === 'Morgan Ellis');
    expect(morgan).toMatchObject({
      filingAuthority: 'City of Sparks',
      office: 'Mayor',
      party: 'nonpartisan',
      officeNonpartisan: true,
      filedOn: '2026-03-13',
      inPrimary: 'elected',
      status: 'unopposed',
      heldForElectionEvidence: true,
    });

    const result = parseNvWashoe(workbook, buildParseContext());
    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(4);
    for (const filing of result.rows) {
      expect(AllowedFilingRowSchema.safeParse(filing.row).success).toBe(true);
    }
    expectNoPersonalData(result.rows);

    const stateFiling = result.rows.find((f) => f.row.name === 'Alice Rivera');
    expect(stateFiling?.row.jurisdiction_text).toBe('State');
    expect(stateFiling?.officeHint).toBe('nv-governor');
    expect(stateFiling?.row.status).toBe('on_ballot');

    const noPrimaryFiling = result.rows.find((f) => f.row.name === 'Devon Carter');
    expect(noPrimaryFiling?.row.status).toBe('filed'); // NO alone conveys NO withdrawal
    expect(noPrimaryFiling?.officeHint).toBe('nv-washoe-county-commission-district-2');

    const electedFiling = result.rows.find((f) => f.row.name === 'Morgan Ellis');
    expect(electedFiling?.row.status).toBe('qualified');
    expect(electedFiling?.officeHint).toBe('nv-sparks-mayor');

    // Verify sanitized workbook drops all forbidden columns before storage.
    const sanitizedBytes = await sanitizeWashoeWorkbook(workbook);
    const serializedText = Buffer.from(sanitizedBytes).toString('latin1');
    expect(serializedText).not.toContain('alice@example.invalid');
    expect(serializedText).not.toContain('555-010-1111');
  });

  it('fetches archive page, discovers workbook, persists sanitized snapshot, and skips unchanged replays', async () => {
    const workbookUrl =
      'https://www.washoecounty.gov/voters/files/Washoe%20County%202026%20Candidates.xlsx';
    const archiveHtml = `<html><body><a href="/voters/files/Washoe%20County%202026%20Candidates.xlsx">Candidates</a></body></html>`;
    const rawWorkbook = await writeXlsx([
      {
        name: 'Candidates',
        rows: [
          ['Title'],
          [null],
          ['Filing Authority', 'Office', 'Candidate Name', 'Party', 'Date Filed', 'In Primary'],
          ['County', 'Sheriff', 'Taylor Brooks', 'Nonpartisan', 46027, 'YES'],
        ],
      },
    ]);

    const fetcher = fakeStreamFetcher({
      [NV_WASHOE_ARCHIVE_URL]: archiveHtml,
      [workbookUrl]: rawWorkbook,
    });
    const bucket = createMemoryBucket();
    const adapter = createNvWashoe({ fetcher });
    const run = fixtureContext({ bucket, fetcher, now: new Date('2026-04-01T12:00:00.000Z') });
    const parse = buildParseContext();

    const snap1 = await adapter.fetch({ run, parse, previous: null });
    expect(snap1).not.toBeNull();
    expect(snap1?.url).toBe(workbookUrl);

    const storedBytes = snap1 ? await bucket.getBytes(snap1.bodyKey) : null;
    expect(storedBytes).not.toBeNull();
    if (storedBytes === null) return;
    const parsed = adapter.parse(storedBytes, parse);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.row.name).toBe('Taylor Brooks');

    const snap2 = await adapter.fetch({
      run,
      parse,
      previous: snap1
        ? {
            url: snap1.url,
            rawKey: snap1.bodyKey,
            sha256: snap1.sha256,
            etag: null,
            lastModified: null,
            fetchedAt: snap1.fetchedAt,
          }
        : null,
    });
    expect(snap2).toBeNull();
  });

  it('throws FilingFormatError for malformed bytes and FilingFetchError when archive lacks workbook link', async () => {
    expect(() =>
      parseNvWashoe(new TextEncoder().encode('<html>Not an xlsx</html>'), buildParseContext()),
    ).toThrow(FilingFormatError);

    const fetcher = fakeStreamFetcher({
      [NV_WASHOE_ARCHIVE_URL]: '<html><body>No links here</body></html>',
    });
    const adapter = createNvWashoe({ fetcher });
    const run = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher,
      now: new Date('2026-04-01T12:00:00.000Z'),
    });
    await expect(
      adapter.fetch({ run, parse: buildParseContext(), previous: null }),
    ).rejects.toThrow(FilingFetchError);
  });

  it('parses the live 2026 Washoe workbook header layout (Name on Ballot, Office Sought, Filing Office, Filed)', async () => {
    const workbook = await writeXlsx([
      {
        name: '2026 Candidates',
        rows: [
          ['2026 Candidates Filed for Office'],
          [
            'Name on Ballot',
            'Party or Nonpartisan Office',
            'Office Sought',
            'Office Type',
            'Filing Office',
            'Filed',
            'In Primary',
          ],
          [
            'Rivera, Alex F.',
            'Democratic Party',
            'Governor',
            'Statewide Partisan Offices',
            'Secretary of State',
            46092,
            'YES',
          ],
          [
            'Vance, Jordan',
            'Libertarian Party of Nevada',
            'Governor',
            'Statewide Partisan Offices',
            'Secretary of State',
            46093,
            'NO',
          ],
          [
            'Ellis, Morgan',
            'Nonpartisan',
            'Mayor',
            'City of Sparks Offices',
            'City Of Sparks',
            46094,
            'Elected',
          ],
        ],
      },
    ]);

    const parsed = parseNvWashoe(workbook, buildParseContext());
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(3);
    expectNoPersonalData(parsed.rows);
    expect(parsed.rows.find((r) => r.row.name === 'Rivera, Alex F.')?.row).toMatchObject({
      party: 'democratic',
      jurisdiction_text: 'State',
      filed_on: '2026-03-11',
      status: 'on_ballot',
    });
    expect(parsed.rows.find((r) => r.row.name === 'Vance, Jordan')?.row.party).toBe('libertarian');
    expect(parsed.rows.find((r) => r.row.name === 'Ellis, Morgan')?.row).toMatchObject({
      party: 'nonpartisan',
      jurisdiction_text: 'City of Sparks',
      status: 'qualified',
    });
  });
});
