import { describe, expect, it } from 'vitest';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  SOURCE,
  SOURCE_IDS,
  TX_TLC_COLUMNS,
  TX_TLC_DATASET_URL,
  parseTxTlcCsv,
  parseTxTlcDatasetLinks,
  parseTxTlcZip,
  txDistrictText,
  txTlcArchiveForDate,
  txTlcDatesForArchives,
  txTlcEntriesForDate,
} from './tx-tlc.ts';
import { ResultsFormatError } from './types.ts';

const HEADER = TX_TLC_COLUMNS.join(',');

const DATASET_HTML = `<!doctype html>
<html><body>
  <a href="https://data.capitol.texas.gov/dataset/35b16aee-0bb0-4866-b1ec-859f1f044241/resource/r1/download/2024-general-vtds-election-data.zip">2024 General</a>
  <a href="https://data.capitol.texas.gov/dataset/35b16aee-0bb0-4866-b1ec-859f1f044241/resource/r2/download/2024-primary-vtds-election-data.zip">2024 Primary</a>
  <a href="https://data.capitol.texas.gov/dataset/35b16aee-0bb0-4866-b1ec-859f1f044241/resource/r3/download/2022-general-vtds-election-data.zip">2022 General</a>
  <a href="https://data.capitol.texas.gov/api/3/action/package_show?id=ignore-api">Never API</a>
  <a href="https://evil.example.test/dataset/x/resource/y/download/2024-general-vtds-election-data.zip">Off host</a>
</body></html>`;

describe('parseTxTlcDatasetLinks & date/archive planning', () => {
  it('extracts only allowed data.capitol.texas.gov zip downloads and never /api/ URLs', () => {
    const archives = parseTxTlcDatasetLinks(DATASET_HTML);
    expect(archives.map((a) => [a.year, a.kind, a.fileName])).toEqual([
      [2024, 'general', '2024-general-vtds-election-data.zip'],
      [2024, 'primary', '2024-primary-vtds-election-data.zip'],
      [2022, 'general', '2022-general-vtds-election-data.zip'],
    ]);
    expect(archives.every((a) => !a.url.includes('/api/'))).toBe(true);

    const dates = txTlcDatesForArchives(archives);
    expect(dates).toContain('2024-11-05');
    expect(dates).toContain('2024-03-05');
    expect(dates).toContain('2024-05-28');
    expect(dates).toContain('2022-11-08');
    expect(dates).toContain('2012-11-06');

    expect(txTlcArchiveForDate(archives, '2024-11-05')?.fileName).toBe(
      '2024-general-vtds-election-data.zip',
    );
    expect(txTlcArchiveForDate(archives, '2024-03-05')?.fileName).toBe(
      '2024-primary-vtds-election-data.zip',
    );
    expect(txTlcArchiveForDate(archives, '2024-05-28')?.fileName).toBe(
      '2024-primary-vtds-election-data.zip',
    );
    expect(txTlcArchiveForDate(archives, '2022-03-01')?.fileName).toBe(
      '2024-general-vtds-election-data.zip',
    );
    expect(txTlcEntriesForDate('2024-11-05')?.map((e) => e.fileName)).toEqual([
      '2024_General_Election_Returns.csv',
    ]);
    expect(txTlcEntriesForDate('2024-03-05')?.map((e) => e.fileName)).toEqual([
      '2024_Democratic_Primary_Election_Returns.csv',
      '2024_Republican_Primary_Election_Returns.csv',
    ]);
  });

  it('extracts district numbers from TLC office names', () => {
    expect(txDistrictText('U.S. Rep 10')).toBe('10');
    expect(txDistrictText('State Sen 15')).toBe('15');
    expect(txDistrictText('State Rep 101')).toBe('101');
    expect(txDistrictText('RR Comm 1')).toBe('1');
    expect(txDistrictText('129th District Judge')).toBe('129');
    expect(txDistrictText('27th Judicial District Attorney')).toBe('27');
    expect(txDistrictText('Dist Atty 27')).toBe('27');
    expect(txDistrictText('Sample Co Comm 3')).toBe('3');
    expect(txDistrictText('County Comm Pct 2')).toBe('2');
    expect(txDistrictText('President')).toBeNull();
  });
});

describe('parseTxTlcCsv & parseTxTlcZip', () => {
  it('sums precinct votes, preserves same-surname different-party opponents, marks write-ins and detects single-county races', () => {
    const csv = [
      HEADER,
      // Multi-county statewide race (jurisdictionText = null).
      'Alpha,1,0001,10001,1,U.S. Sen,Example,D,N,120',
      'Beta,3,0002,30002,2,U.S. Sen,Example,D,N,80',
      'Alpha,1,0001,10001,1,U.S. Sen,Sample,R,Y,150',
      'Beta,3,0002,30002,2,U.S. Sen,Sample,R,Y,90',
      // Same-surname opponents of different parties MUST stay separate.
      'Alpha,1,0001,10001,1,State Rep 41,Placeholder,D,Y,210',
      'Alpha,1,0001,10001,1,State Rep 41,Placeholder,R,N,190',
      // Named write-in (Party = W) + aggregated write-in line.
      'Beta,3,0002,30002,2,State Rep 10,Synthetic,R,Y,400',
      'Beta,3,0002,30002,2,State Rep 10,WriteInPerson,W,N,25',
      'Beta,3,0002,30002,2,State Rep 10,Write-In,W,N,7',
      // Single-county race (jurisdictionText = 'Alpha').
      'Alpha,1,0001,10001,1,Alpha Sheriff,Demo,D,Y,310',
      'Alpha,1,0002,10002,3,Alpha Sheriff,Demo,D,Y,90',
      'Alpha,1,0001,10001,1,Alpha Sheriff,Fixture,R,N,280',
    ].join('\n');

    const tallies = parseTxTlcCsv(csv, {
      electionLabel: '2024 General Election',
      contestParty: null,
    });
    expect(tallies).toEqual([
      {
        contestName: 'Alpha Sheriff',
        jurisdictionText: 'Alpha',
        districtText: null,
        partyText: null,
        electionLabel: '2024 General Election',
        magnitude: null,
        candidates: [
          { name: 'Demo', partyText: 'Democratic', votes: 400, writeIn: false },
          { name: 'Fixture', partyText: 'Republican', votes: 280, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'State Rep 10',
        jurisdictionText: 'Beta',
        districtText: '10',
        partyText: null,
        electionLabel: '2024 General Election',
        magnitude: null,
        candidates: [
          { name: 'Synthetic', partyText: 'Republican', votes: 400, writeIn: false },
          { name: 'WriteInPerson', partyText: null, votes: 25, writeIn: true },
        ],
        writeInTotal: 7,
      },
      {
        contestName: 'State Rep 41',
        jurisdictionText: 'Alpha',
        districtText: '41',
        partyText: null,
        electionLabel: '2024 General Election',
        magnitude: null,
        candidates: [
          { name: 'Placeholder', partyText: 'Democratic', votes: 210, writeIn: false },
          { name: 'Placeholder', partyText: 'Republican', votes: 190, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'U.S. Sen',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: '2024 General Election',
        magnitude: null,
        candidates: [
          { name: 'Example', partyText: 'Democratic', votes: 200, writeIn: false },
          { name: 'Sample', partyText: 'Republican', votes: 240, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);
  });

  it('reads both Democratic and Republican primary CSVs from a VTD zip for a primary date', async () => {
    const demCsv = `${HEADER}\nAlpha,1,0001,10001,1,U.S. Sen,DemOne,D,N,100\nAlpha,1,0001,10001,1,U.S. Sen,DemTwo,D,N,60\n`;
    const repCsv = `${HEADER}\nAlpha,1,0001,10001,1,U.S. Sen,RepOne,R,Y,220\nAlpha,1,0001,10001,1,U.S. Sen,RepTwo,R,N,80\n`;
    const zipBytes = storedZip([
      {
        name: '2024_Democratic_Primary_Election_Returns.csv',
        data: Buffer.from(demCsv, 'utf8'),
      },
      {
        name: '2024_Republican_Primary_Election_Returns.csv',
        data: Buffer.from(repCsv, 'utf8'),
      },
    ]);
    const tallies = await parseTxTlcZip(zipBytes, '2024-03-05');
    expect(tallies).toHaveLength(2);
    expect(tallies.map((t) => [t.partyText, t.electionLabel, t.candidates.length])).toEqual([
      ['Democratic', '2024 Democratic Primary', 2],
      ['Republican', '2024 Republican Primary', 2],
    ]);
  });

  it('rejects unknown CSV headers with ResultsFormatError', () => {
    expect(() =>
      parseTxTlcCsv('Wrong,Header\n1,2\n', {
        electionLabel: '2024 General Election',
        contestParty: null,
      }),
    ).toThrow(ResultsFormatError);
  });

  it('reads subdirectory zip entries, _Returns fallback names, case-insensitive headers, and formatted vote numbers', async () => {
    const csv = [
      TX_TLC_COLUMNS.map((c) => c.toUpperCase()).join(','),
      'Alpha,1,0001,10001,1,U.S. Sen,SyntheticOne,D,N,"1,250.0"',
      'Beta,3,0002,30002,2,U.S. Sen,SyntheticOne,D,N,750',
    ].join('\n');
    const zipBytes = storedZip([
      { name: '__MACOSX/._2024_Democratic_Primary_Returns.csv', data: Buffer.from('junk', 'utf8') },
      { name: 'nested/2024_Democratic_Primary_Returns.csv', data: Buffer.from(csv, 'utf8') },
    ]);
    const tallies = await parseTxTlcZip(zipBytes, '2024-03-05');
    expect(tallies).toHaveLength(1);
    expect(tallies[0]).toMatchObject({
      contestName: 'U.S. Sen',
      partyText: 'Democratic',
      candidates: [{ name: 'SyntheticOne', partyText: 'Democratic', votes: 2000, writeIn: false }],
    });
  });
});

describe('tx-tlc-results StateResultsSource', () => {
  it('lists dates, fetches the zip without calling /api/, and parses it end-to-end', async () => {
    expect(SOURCE_IDS).toEqual(['tx-tlc-results']);
    expect(SOURCE).toMatchObject({
      id: 'tx-tlc-results',
      state: 'TX',
      status: 'export',
      resolver: 'inventory',
    });

    const genCsv = `${HEADER}\nAlpha,1,0001,10001,1,U.S. Rep 10,AlphaCandidate,D,N,300\nBeta,3,0002,30002,2,U.S. Rep 10,BetaCandidate,R,Y,450\n`;
    const zipBytes = storedZip([
      { name: '2024_General_Election_Returns.csv', data: Buffer.from(genCsv, 'utf8') },
    ]);
    const zipUrl =
      'https://data.capitol.texas.gov/dataset/35b16aee-0bb0-4866-b1ec-859f1f044241/resource/r1/download/2024-general-vtds-election-data.zip';

    const { bucket, ctx, fetcher } = scriptedRun((url) => {
      if (url === TX_TLC_DATASET_URL) {
        return { kind: 'body', contentType: 'text/html', body: Buffer.from(DATASET_HTML, 'utf8') };
      }
      if (url === zipUrl) {
        return { kind: 'body', contentType: 'application/zip', body: zipBytes };
      }
      return undefined;
    });

    const dates = await SOURCE.listDates(ctx);
    expect(dates).toContain('2024-11-05');

    const stored = await SOURCE.fetchDate(ctx, '2024-11-05', null);
    expect(stored).not.toBeNull();
    expect(stored?.url).toBe(zipUrl);
    expect(fetcher.requests.every((req) => !req.url.includes('/api/'))).toBe(true);

    const raw = stored === null ? null : await bucket.getBytes(stored.objectKey);
    expect(raw).not.toBeNull();
    const tallies = await SOURCE.parse(raw ?? new Uint8Array(), '2024-11-05');
    expect(tallies).toHaveLength(1);
    expect(tallies[0]).toMatchObject({
      contestName: 'U.S. Rep 10',
      districtText: '10',
      jurisdictionText: null,
      candidates: [
        { name: 'AlphaCandidate', partyText: 'Democratic', votes: 300, writeIn: false },
        { name: 'BetaCandidate', partyText: 'Republican', votes: 450, writeIn: false },
      ],
    });
  });
});
