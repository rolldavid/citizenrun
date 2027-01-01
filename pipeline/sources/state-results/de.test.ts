import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  DE_ARCHIVE_URL,
  DE_CERTIFIED_LABEL,
  DE_COLUMNS,
  DE_OPEN_DATA_CSV_URL,
  SOURCE,
  SOURCE_IDS,
  deCertifiedReportUrl,
  deElections,
  deOpenDataUrl,
  deResults,
  extractDeOpenDataUrl,
  parseDeSpecialHtml,
  parseDeSpecialPdf,
  parseDeSpecialPdfLines,
  parseDeText,
} from './de.ts';
import { certifiedPageSeen } from './store.ts';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../__fixtures__/state-results-3/de');

async function sample(file: string): Promise<{ bytes: Uint8Array; url: string }> {
  const { bytes, meta } = await readSavedSample(join(DIR, file));
  return { bytes, url: meta.url };
}

function find(
  list: readonly ContestTally[],
  name: string,
  party: string | null = null,
): ContestTally {
  const found = list.find((t) => t.contestName === name && t.partyText === party);
  if (found === undefined) throw new Error(`no contest ${name} ${party ?? ''}`);
  return found;
}

function votes(t: ContestTally): [string, string | null, number][] {
  return t.candidates.map((c) => [c.name, c.partyText, c.votes]);
}

describe('de-sos-results parse', () => {
  it('reads a general: an office per contest, county and city offices with their place', async () => {
    const { bytes } = await sample('GE2024.csv');
    const list = await deResults.parse(bytes, '2024-11-05');
    // Hand-checked against the file.
    const mayor = find(list, 'City of Wilmington Mayor');
    expect(mayor).toMatchObject({
      jurisdictionText: 'Wilmington',
      districtText: null,
      electionLabel: '2024 General Election',
      magnitude: null,
      writeInTotal: 0,
    });
    expect(votes(mayor)).toEqual([['JOHN C. CARNEY JR.', 'Democratic Party', 24191]]);
    expect(votes(find(list, 'City of Wilmington City Council Member At-Large'))).toEqual([
      ['ALEXANDER HACKETT', 'Democratic Party', 20871],
      ['JAMES SPADOLA', 'Republican Party', 6802],
      ['LATISHA "TISH" BRACY', 'Democratic Party', 20709],
      ['MARIA D. CABRERA', 'Democratic Party', 19850],
      ['SHAWN DOTTERY', 'Republican Party', 3874],
    ]);
    const sussex = find(list, 'Sussex County Council District 3');
    expect(sussex.jurisdictionText).toBe('Sussex');
    expect(votes(sussex)).toEqual([
      ['JANE GRUENEBAUM', 'Democratic Party', 20617],
      ['MARK SCHAEFFER', 'Republican Party', 17062],
    ]);
    expect(find(list, 'Kent County Levy Court District 1').jurisdictionText).toBe('Kent');
    // A state office has no one place.
    expect(find(list, 'Governor').jurisdictionText).toBeNull();
  });

  it('reads a primary: each party’s contest of an office on its own', async () => {
    const { bytes } = await sample('PR2020.csv');
    const list = await deResults.parse(bytes, '2020-09-15');
    const senateD = find(list, 'U.S. Senator', 'Democratic');
    expect(senateD).toMatchObject({
      jurisdictionText: null,
      electionLabel: '2020 State Primary Election',
    });
    expect(votes(senateD)).toEqual([
      ['CHRISTOPHER A. COONS', 'Democratic', 87332],
      ['JESSICA SCARANE', 'Democratic', 32547],
    ]);
    expect(votes(find(list, 'U.S. Senator', 'Republican'))).toEqual([
      ['JAMES "JIM" DEMARTINO', 'Republican', 23266],
      ['LAUREN WITZKE', 'Republican', 30702],
    ]);
    const mayor = find(list, 'Wilmington City Mayor', 'Democratic');
    expect(mayor.jurisdictionText).toBe('Wilmington');
    expect(votes(mayor)).toEqual([
      ['JUSTEN WRIGHT', 'Democratic', 3076],
      ['MICHAEL S. PURZYCKI', 'Democratic', 6136],
      ['VELDA JONES-POTTER', 'Democratic', 5096],
    ]);
  });

  it('a presidential primary is a primary, read on the date it was held', async () => {
    const { bytes } = await sample('PP2020.csv');
    // The file's rows keep the date first set (April 28); the archive's is July 7.
    const list = await deResults.parse(bytes, '2020-07-07');
    expect(list.map((t) => [t.contestName, t.partyText, t.candidates.length])).toEqual([
      ['President', 'Democratic', 3],
      ['President', 'Republican', 2],
    ]);
  });

  it('a file holding earlier elections is read for the date’s rows only', async () => {
    const { bytes } = await sample('PR2026.csv');
    const primary = await deResults.parse(bytes, '2026-09-15');
    expect(primary.map((t) => [t.contestName, t.partyText, t.electionLabel])).toEqual([
      ['State Representative District 3', 'Democratic Party', '2026 Primary Election'],
      ['State Representative District 32', 'Democratic Party', '2026 Primary Election'],
    ]);
    expect(primary[0]?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['BRANDEN FLETCHER-DOMINGUEZ', 875],
      ['JOSUE O. ORTEGA', 330],
      ['LADONNA GRAHAM', 152],
      ['YOLANDA M. MCCOY', 669],
    ]);
    // A school board election of May: each district a contest of its election.
    const board = await deResults.parse(bytes, '2023-05-09');
    expect(
      board.map((t) => [
        t.contestName,
        t.electionLabel,
        t.partyText,
        t.candidates.map((c) => [c.name, c.votes]),
      ]),
    ).toEqual([
      [
        'District A',
        'Red Clay Consolidated School Board Election',
        null,
        [
          ['AJE ENGLISH-WYNN', 2616],
          ['JOHN SHULLI', 1973],
        ],
      ],
      [
        'District D',
        'Red Clay Consolidated School Board Election',
        null,
        [
          ['CARLUCCI COELHO', 1925],
          ['JOSE MATTHEWS', 2741],
        ],
      ],
    ]);
    // A date the file does not hold, in a file of several dates, has no rows.
    await expect(deResults.parse(bytes, '2020-07-07')).resolves.toEqual([]);
  });

  it('an unknown header or a broken file fails', async () => {
    const text = decodeText((await sample('PP2020.csv')).bytes);
    const date = '2020-07-07';
    expect(() => parseDeText(text.replace('"office"', '"contest"'), date)).toThrow(
      ResultsFormatError,
    );
    expect(() => parseDeText(`${text}"President","A\n`, date)).toThrow(ResultsFormatError);
    expect(text.split('\n')[0]?.replaceAll('"', '').split(',')).toEqual(DE_COLUMNS);
  });
});

describe('de-sos-results archive and downloads', () => {
  it('is the registered shape', () => {
    expect(SOURCE_IDS).toEqual(['de-sos-results']);
    expect(SOURCE).toMatchObject({
      id: 'de-sos-results',
      state: 'DE',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: DE_CERTIFIED_LABEL,
      parserVersion: 2,
    });
  });

  it('lists CSV elections and special election HTML/PDF reports while normalizing double slashes', async () => {
    const elections = deElections(decodeText((await sample('election_archive.html')).bytes));
    expect(elections).toContainEqual({
      date: '2024-11-05',
      kind: 'csv',
      name: '2024 General Election',
      reportUrl: 'https://elections.delaware.gov/reports/GE2024.html',
      csvUrl: 'https://elections.delaware.gov/reports/GE2024.csv',
    });
    // The presidential primary's date is the archive's, not the file's.
    expect(elections).toContainEqual({
      date: '2020-07-07',
      kind: 'csv',
      name: '2020 Presidential Primary Election',
      reportUrl: 'https://elections.delaware.gov/reports/PP2020.html',
      csvUrl: 'https://elections.delaware.gov/reports/PP2020.csv',
    });
    expect(elections).toContainEqual({
      date: '2026-11-03',
      kind: 'csv',
      name: '2026 General Election',
      reportUrl: 'https://elections.delaware.gov/results/enr/GE2026.html',
      csvUrl: 'https://elections.delaware.gov/results/enr/GE2026.csv',
    });
    // Special elections under /elections/special/ (including normalized //special/ path).
    expect(elections).toContainEqual({
      date: '2026-12-08',
      kind: 'special_html',
      name: '2026 New Castle County Council District 10 Special Election',
      reportUrl:
        'https://elections.delaware.gov/elections/special/20261208_ncc_council_district_10/xd1026_official_results.html',
      csvUrl: null,
    });
    expect(elections).toContainEqual({
      date: '2025-08-05',
      kind: 'special_pdf',
      name: 'Special Election Representative District 20',
      reportUrl:
        'https://elections.delaware.gov/elections/special/20250805_rd20/XB2025_OfficialResults.pdf',
      csvUrl: null,
    });
    expect(elections.filter((e) => e.date === '2025-02-15')).toEqual([
      {
        date: '2025-02-15',
        kind: 'special_pdf',
        name: 'Special Election Senate District 1',
        reportUrl:
          'https://elections.delaware.gov/elections/special/20250215_sd01/2025SpecialElection_SD01_OfficialResults.pdf',
        csvUrl: null,
      },
      {
        date: '2025-02-15',
        kind: 'special_pdf',
        name: 'Special Election Senate District 5',
        reportUrl:
          'https://elections.delaware.gov/elections/special/20250215_sd05/2025SpecialElection_SD05_OfficialResults.pdf',
        csvUrl: null,
      },
    ]);
    // 2018 HTML/text archive rows stay excluded.
    expect(elections.map((e) => e.date)).not.toContain('2018-11-06');
  });

  it('falls back to the Delaware Open Data table when GE2026.csv returns 404 and checks official status from the certificate page', async () => {
    const archive = await sample('election_archive.html');
    const general = await sample('GE2024.csv');
    const ge2026Page =
      '<html><body><h1>2026 General Election Official Results</h1><a href="https://data.delaware.gov/resource/4hbv-7brf.csv">Open Data</a></body></html>';
    const openDataCsv = [
      'office,candidatename,partyname,electiondate,totalvotessum,xmlreporttime,electionname',
      '"Attorney General","Kathy Jennings","Democratic Party","2026-11-03T00:00:00.000","220145","2026-11-12T15:00:00","2026 General Election"',
      '"New Castle County Sheriff","Scott T. Phillips","Democratic Party","2026-11-03T00:00:00.000","128410","2026-11-12T15:00:00","2026 General Election"',
      '"New Castle County Register of Wills","Ciro Poppiti","Democratic Party","2026-11-03T00:00:00.000","125900","2026-11-12T15:00:00","2026 General Election"',
      '"Kent County Levy Court District 1","Joanne Masten","Democratic Party","2026-11-03T00:00:00.000","9821","2026-11-12T15:00:00","2026 General Election"',
      '"Sussex County Council District 1","Matthew Lloyd","Republican Party","2026-11-03T00:00:00.000","21300","2026-11-12T15:00:00","2026 General Election"',
    ].join('\n');
    const expectedOpenDataUrl = deOpenDataUrl('2026-11-03', DE_OPEN_DATA_CSV_URL);

    expect(extractDeOpenDataUrl(ge2026Page)).toBe(DE_OPEN_DATA_CSV_URL);
    expect(expectedOpenDataUrl).toContain('$limit=50000');

    const { ctx, bucket, fetcher } = scriptedRun((url) => {
      if (url === DE_ARCHIVE_URL)
        return { kind: 'body', contentType: 'text/html', body: archive.bytes };
      if (url === general.url)
        return { kind: 'body', contentType: 'text/csv', body: general.bytes };
      if (url === 'https://elections.delaware.gov/results/enr/GE2026.html')
        return { kind: 'body', contentType: 'text/html', body: ge2026Page };
      if (url === 'https://elections.delaware.gov/results/enr/Election_VoterTurnout_ID_GE2026.json')
        return {
          kind: 'body',
          contentType: 'application/json',
          body: '[{"Election Id":"GE2026","Election Name":"2026 General Election","Results Type":"OFFICIAL RESULTS"}]',
        };
      if (url === expectedOpenDataUrl)
        return { kind: 'body', contentType: 'text/csv', body: openDataCsv };
      return undefined;
    });

    expect(await deResults.listDates(ctx)).toEqual([
      '2020-07-07',
      '2020-09-15',
      '2020-11-03',
      '2022-03-05',
      '2022-09-13',
      '2022-11-08',
      '2023-12-21',
      '2024-09-10',
      '2024-11-05',
      '2025-02-15',
      '2025-08-05',
      '2026-09-15',
      '2026-11-03',
      '2026-12-08',
    ]);
    expect(await deResults.fetchDate(ctx, '2024-11-05', null)).toMatchObject({
      date: '2024-11-05',
      url: general.url,
    });

    const stored2026 = await deResults.fetchDate(ctx, '2026-11-03', null);
    expect(stored2026).toMatchObject({
      date: '2026-11-03',
      url: expectedOpenDataUrl,
    });
    expect(await deResults.fetchDate(ctx, '2018-11-06', null)).toBeNull();
    expect(fetcher.requests.map((r) => [r.mode, r.url])).toEqual([
      ['fetch', DE_ARCHIVE_URL],
      ['download', general.url],
      ['download', 'https://elections.delaware.gov/results/enr/GE2026.csv'],
      ['fetch', 'https://elections.delaware.gov/results/enr/GE2026.html'],
      ['download', expectedOpenDataUrl],
    ]);

    if (stored2026 === null) throw new Error('expected stored 2026 export');
    const raw2026 = await bucket.getBytes(stored2026.objectKey);
    if (raw2026 === null) throw new Error('expected raw 2026 bytes');
    const tallies2026 = await deResults.parse(raw2026, '2026-11-03');
    expect(tallies2026.map((t) => [t.jurisdictionText, t.contestName])).toEqual([
      [null, 'Attorney General'],
      ['Kent', 'Kent County Levy Court District 1'],
      ['New Castle', 'New Castle County Register of Wills'],
      ['New Castle', 'New Castle County Sheriff'],
      ['Sussex', 'Sussex County Council District 1'],
    ]);
    // Open data CSV carries no official mark itself; certifiedPageSeen verifies the ENR JSON status endpoint.
    expect(await SOURCE.certifiedStored?.(stored2026, raw2026)).toBe(false);
    expect(deCertifiedReportUrl(stored2026)).toBe(
      'https://elections.delaware.gov/results/enr/Election_VoterTurnout_ID_GE2026.json',
    );
    expect(DE_CERTIFIED_LABEL).toBe('OFFICIAL RESULTS');
    expect(await certifiedPageSeen(ctx, SOURCE, stored2026)).toBe(true);
  });

  it('parses special election HTML pages such as New Castle County Council District 10 (Dec 8, 2026)', async () => {
    const specialHtml = `<!doctype html><html><head><title>2026 New Castle County Council District 10 Special Election - Official Results</title></head><body>
      <h1>2026 New Castle County Council District 10 Special Election</h1>
      <h2>Official Results</h2>
      <table>
        <thead><tr><th>Candidate</th><th>Party</th><th>Machine</th><th>Absentee</th><th>Early</th><th>Total Votes</th><th>Percent</th></tr></thead>
        <tbody>
          <tr><td>Jea P. Street Jr.</td><td>Democratic Party</td><td>512</td><td>84</td><td>122</td><td>718</td><td>85.27%</td></tr>
          <tr><td>Jordan Example</td><td>Republican Party</td><td>88</td><td>14</td><td>22</td><td>124</td><td>14.73%</td></tr>
          <tr><td>Total</td><td></td><td>600</td><td>98</td><td>144</td><td>842</td><td>100.00%</td></tr>
        </tbody>
      </table>
    </body></html>`;

    const tallies = parseDeSpecialHtml(specialHtml);
    expect(tallies).toEqual([
      {
        contestName: 'New Castle County Council District 10',
        jurisdictionText: 'New Castle',
        districtText: null,
        partyText: null,
        electionLabel: '2026 New Castle County Council District 10 Special Election',
        magnitude: 1,
        candidates: [
          { name: 'Jea P. Street Jr.', partyText: 'Democratic Party', votes: 718, writeIn: false },
          { name: 'Jordan Example', partyText: 'Republican Party', votes: 124, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);

    const raw = Buffer.from(specialHtml, 'utf8');
    expect(await deResults.parse(raw, '2026-12-08')).toEqual(tallies);
    expect(
      await SOURCE.certifiedStored?.(
        {
          date: '2026-12-08',
          objectKey: 'datasets/de-sos-results-20261208/2026-12-10/xd1026_official_results.html',
          url: 'https://elections.delaware.gov/elections/special/20261208_ncc_council_district_10/xd1026_official_results.html',
          sha256: 'a'.repeat(64),
          etag: null,
          lastModified: null,
          fetchedAt: '2026-12-10T00:00:00.000Z',
        },
        raw,
      ),
    ).toBe(true);
    expect(
      await SOURCE.certifiedStored?.(
        {
          date: '2026-12-08',
          objectKey: 'datasets/de-sos-results-20261208/2026-12-09/xd1026.html',
          url: 'https://elections.delaware.gov/elections/special/20261208_ncc_council_district_10/xd1026.html',
          sha256: 'a'.repeat(64),
          etag: null,
          lastModified: null,
          fetchedAt: '2026-12-09T00:00:00.000Z',
        },
        Buffer.from(specialHtml.replaceAll('Official Results', 'Unofficial Results'), 'utf8'),
      ),
    ).toBe(false);
  });

  it('parses special election PDF text lines and bundles two same-day 2025 legislative special elections', async () => {
    const rd20Lines = [
      'State of Delaware - Department of Elections',
      '2025 Special Election Representative District 20',
      'Official Results',
      'Candidate Party Machine Absentee Early Total Votes Percent',
      'Alonna Berry Democratic Party 1,920 410 812 3,142 51.40%',
      'Nikki Miller Republican Party 2,100 260 611 2,971 48.60%',
      'Total 4,020 670 1,423 6,113 100.00%',
    ];
    expect(parseDeSpecialPdfLines(rd20Lines)).toEqual([
      {
        contestName: 'State Representative District 20',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: '2025 Special Election Representative District 20',
        magnitude: 1,
        candidates: [
          { name: 'Alonna Berry', partyText: 'Democratic Party', votes: 3142, writeIn: false },
          { name: 'Nikki Miller', partyText: 'Republican Party', votes: 2971, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);

    // Build minimal real single-page PDFs for both February 15, 2025 Senate special elections.
    const makeSimplePdf = (lines: readonly string[]): Uint8Array => {
      const escaped = lines
        .map(
          (line, i) =>
            `BT /F1 10 Tf 50 ${String(720 - i * 16)} Td (${line.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)')}) Tj ET`,
        )
        .join('\n');
      const objs = [
        '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
        '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
        '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj',
        '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
        `5 0 obj << /Length ${String(Buffer.byteLength(escaped, 'utf8'))} >> stream\n${escaped}\nendstream endobj`,
      ];
      let out = '%PDF-1.4\n';
      const offsets: number[] = [0];
      for (const obj of objs) {
        offsets.push(Buffer.byteLength(out, 'utf8'));
        out += `${obj}\n`;
      }
      const xrefOffset = Buffer.byteLength(out, 'utf8');
      out += `xref\n0 ${String(objs.length + 1)}\n0000000000 65535 f \n`;
      for (let i = 1; i < offsets.length; i += 1) {
        out += `${String(offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`;
      }
      out += `trailer << /Size ${String(objs.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xrefOffset)}\n%%EOF\n`;
      return Buffer.from(out, 'utf8');
    };

    const sd01Pdf = makeSimplePdf([
      '2025 Special Election Senate District 1',
      'Official Results',
      'Dan Cruce Democratic Party 3,410 77.50%',
      'Steve Washington Republican Party 990 22.50%',
      'Total 4,400 100.00%',
    ]);
    const sd05Pdf = makeSimplePdf([
      '2025 Special Election Senate District 5',
      'Official Results',
      'Ray Seigfried Democratic Party 3,120 68.10%',
      'Brent Burdge Republican Party 1,462 31.90%',
      'Total 4,582 100.00%',
    ]);

    const sd01Tallies = await parseDeSpecialPdf(sd01Pdf);
    expect(sd01Tallies[0]?.contestName).toBe('State Senator District 1');
    expect(sd01Tallies[0]?.candidates[0]).toMatchObject({ name: 'Dan Cruce', votes: 3410 });

    const archive = await sample('election_archive.html');
    const { ctx, bucket } = scriptedRun((url) => {
      if (url === DE_ARCHIVE_URL)
        return { kind: 'body', contentType: 'text/html', body: archive.bytes };
      if (
        url ===
        'https://elections.delaware.gov/elections/special/20250215_sd01/2025SpecialElection_SD01_OfficialResults.pdf'
      ) {
        return { kind: 'body', contentType: 'application/pdf', body: sd01Pdf };
      }
      if (
        url ===
        'https://elections.delaware.gov/elections/special/20250215_sd05/2025SpecialElection_SD05_OfficialResults.pdf'
      ) {
        return { kind: 'body', contentType: 'application/pdf', body: sd05Pdf };
      }
      return undefined;
    });

    const bundled = await deResults.fetchDate(ctx, '2025-02-15', null);
    if (bundled === null) throw new Error('expected bundled special elections');
    const rawBundle = await bucket.getBytes(bundled.objectKey);
    if (rawBundle === null) throw new Error('expected bundled bytes');
    expect(await SOURCE.certifiedStored?.(bundled, rawBundle)).toBe(true);
    const bundledTallies = await deResults.parse(rawBundle, '2025-02-15');
    expect(bundledTallies.map((t) => t.contestName)).toEqual([
      'State Senator District 1',
      'State Senator District 5',
    ]);
  });
});
