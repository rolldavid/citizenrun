import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';
import { SOURCE, SOURCE_IDS, TN_RESULTS_URL, parseTnResultsPage, parseTnWorkbook } from './tn.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';

async function syntheticWorkbook(
  rows: readonly (readonly (string | number | null)[])[],
): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('SOFFICEL');
  for (const row of rows) {
    ws.addRow([...row]);
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

const SYNTHETIC_HTML = `<!doctype html>
<html><body>
  <div class="accordion-item">
    <h3>November 3, 2026 General Election</h3>
    <a href="https://sos-prod.tnsosgovfiles.com/s3fs-public/document/20261103ResultsbyPrecinct.xlsx">Results by Precinct Spreadsheet</a>
  </div>
  <div class="accordion-item">
    <h3>November 5, 2024 General Election</h3>
    <a href="https://sos-prod.tnsosgovfiles.com/s3fs-public/document/20241105AllbyPrecinct.xlsx">Results by Precinct Spreadsheet</a>
  </div>
  <div class="accordion-item">
    <h3>November 3, 2020 General Election</h3>
    <a href="https://sos-tn-gov-files.tnsosfiles.com/Nov2020PrecinctDetail.xlsx">Results by Precinct Spreadsheet</a>
  </div>
  <div class="accordion-item">
    <h3>November 2, 2010 General Election</h3>
    <a href="https://sos-prod.tnsosgovfiles.com/s3fs-public/document/November2010.xls">Legacy Spreadsheet</a>
  </div>
  <div class="accordion-item">
    <h3>External Link Ignored</h3>
    <a href="https://example.test/20241105AllbyPrecinct.xlsx">Untrusted Host</a>
  </div>
</body></html>`;

describe('tn-sos-results', () => {
  it('registers as an active export source using the contest inventory', () => {
    expect(SOURCE_IDS).toEqual(['tn-sos-results']);
    expect(SOURCE).toMatchObject({
      id: 'tn-sos-results',
      state: 'TN',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 2,
    });
  });

  it('extracts official xlsx workbook URLs by election date and skips legacy xls or off-host links', () => {
    const files = parseTnResultsPage(SYNTHETIC_HTML, TN_RESULTS_URL);
    expect([...files.entries()]).toEqual([
      [
        '2026-11-03',
        'https://sos-prod.tnsosgovfiles.com/s3fs-public/document/20261103ResultsbyPrecinct.xlsx',
      ],
      [
        '2024-11-05',
        'https://sos-prod.tnsosgovfiles.com/s3fs-public/document/20241105AllbyPrecinct.xlsx',
      ],
      ['2020-11-03', 'https://sos-tn-gov-files.tnsosfiles.com/Nov2020PrecinctDetail.xlsx'],
    ]);
  });

  it('aggregates precinct rows across counties, separates primary parties, and parses named write-ins', async () => {
    const xlsx = await syntheticWorkbook([
      [
        'COUNTY',
        'PRCTSEQ',
        'PRECINCT',
        'OFFICENAME',
        'ELECTDATE',
        'ELECTTYPE',
        'COL1HDG',
        'RNAME1',
        'PARTY1',
        'PVTALLY1',
        'COL2HDG',
        'RNAME2',
        'PARTY2',
        'PVTALLY2',
        'COL3HDG',
        'RNAME3',
        'PARTY3',
        'PVTALLY3',
      ],
      [
        'County Alpha',
        '0001',
        'Precinct 1',
        'United States Senate',
        '2024-11-05',
        'State General',
        '1',
        'Fixture Candidate A',
        'Republican',
        120,
        '2',
        'Fixture Candidate B',
        'Democratic',
        85,
        '3',
        'Write-In - Fixture Candidate W',
        '',
        4,
      ],
      [
        'County Beta',
        '0001',
        'Precinct 2',
        'United States Senate',
        '2024-11-05',
        'State General',
        '1',
        'Fixture Candidate A',
        'Republican',
        200,
        '2',
        'Fixture Candidate B',
        'Democratic',
        150,
        '3',
        'Write-In - Fixture Candidate W',
        '',
        6,
      ],
      [
        'County Alpha',
        '0001',
        'Precinct 1',
        'Tennessee House of Representatives District 99',
        '2024-11-05',
        'State General',
        '1',
        'Fixture Candidate C',
        'Republican',
        95,
        '2',
        'Write-In',
        '',
        3,
        '',
        '',
        '',
        '',
      ],
    ]);

    const tallies = parseTnWorkbook(xlsx);
    expect(tallies).toHaveLength(2);

    expect(tallies.find((t) => t.contestName === 'United States Senate')).toEqual({
      contestName: 'United States Senate',
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: 'State General',
      magnitude: null,
      candidates: [
        { name: 'Fixture Candidate A', partyText: 'Republican', votes: 320, writeIn: false },
        { name: 'Fixture Candidate B', partyText: 'Democratic', votes: 235, writeIn: false },
        { name: 'Fixture Candidate W', partyText: null, votes: 10, writeIn: true },
      ],
      writeInTotal: 0,
    });

    expect(
      tallies.find((t) => t.contestName === 'Tennessee House of Representatives District 99'),
    ).toEqual({
      contestName: 'Tennessee House of Representatives District 99',
      jurisdictionText: 'County Alpha',
      districtText: null,
      partyText: null,
      electionLabel: 'State General',
      magnitude: null,
      candidates: [
        { name: 'Fixture Candidate C', partyText: 'Republican', votes: 95, writeIn: false },
      ],
      writeInTotal: 3,
    });
  });

  it('keeps Democratic and Republican primary contests separate when sharing an office name', async () => {
    const xlsx = await syntheticWorkbook([
      ['COUNTY', 'OFFICENAME', 'ELECTDATE', 'ELECTTYPE', 'RNAME1', 'PARTY1', 'PVTALLY1'],
      [
        'County Alpha',
        'Governor',
        '2026-08-06',
        'Democratic Primary',
        'Fixture Dem Candidate',
        'Democratic',
        410,
      ],
      [
        'County Alpha',
        'Governor',
        '2026-08-06',
        'Republican Primary',
        'Fixture Rep Candidate',
        'Republican',
        620,
      ],
    ]);
    const tallies = await SOURCE.parse(xlsx, '2026-08-06');
    expect(tallies).toHaveLength(2);
    expect(tallies.map((t) => [t.contestName, t.partyText, t.candidates[0]?.votes])).toEqual([
      ['Governor', 'Democratic', 410],
      ['Governor', 'Republican', 620],
    ]);
  });

  it('lists dates and fetches the matching workbook into the store', async () => {
    const xlsx = await syntheticWorkbook([
      ['COUNTY', 'OFFICENAME', 'ELECTDATE', 'ELECTTYPE', 'RNAME1', 'PARTY1', 'PVTALLY1'],
      [
        'County Alpha',
        'United States Senate',
        '2024-11-05',
        'State General',
        'Fixture A',
        'Republican',
        50,
      ],
    ]);
    const { ctx, fetcher } = tableContext({
      [TN_RESULTS_URL]: new Uint8Array(Buffer.from(SYNTHETIC_HTML, 'utf8')),
      'https://sos-prod.tnsosgovfiles.com/s3fs-public/document/20241105AllbyPrecinct.xlsx': xlsx,
    });
    expect(await SOURCE.listDates(ctx)).toEqual(['2020-11-03', '2024-11-05', '2026-11-03']);
    const stored = await SOURCE.fetchDate(ctx, '2024-11-05', null);
    expect(stored).toMatchObject({
      date: '2024-11-05',
      url: 'https://sos-prod.tnsosgovfiles.com/s3fs-public/document/20241105AllbyPrecinct.xlsx',
    });
    expect(fetcher.calls.at(-1)?.url).toBe(
      'https://sos-prod.tnsosgovfiles.com/s3fs-public/document/20241105AllbyPrecinct.xlsx',
    );
    await expect(SOURCE.fetchDate(ctx, '2023-11-07', null)).rejects.toThrow(ResultsFetchError);
  });

  it('rejects malformed bytes and workbooks with unknown headers', async () => {
    await expect(SOURCE.parse(new Uint8Array(), '2024-11-05')).rejects.toThrow(ResultsFormatError);
    await expect(
      SOURCE.parse(new TextEncoder().encode('Office,Candidate,Votes\nMayor,A,1\n'), '2024-11-05'),
    ).rejects.toThrow(ResultsFormatError);
    const badHeader = await syntheticWorkbook([
      ['FOO', 'BAR'],
      ['x', 'y'],
    ]);
    await expect(SOURCE.parse(badHeader, '2024-11-05')).rejects.toThrow(ResultsFormatError);
  });
});
