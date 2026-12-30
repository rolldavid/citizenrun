import { describe, expect, it } from 'vitest';
import {
  KS_2026_COUNTY_CANVASS_FEEDS,
  KS_2026_HANDOVER_DATE,
  KS_EVEN_YEAR_CITIES,
  KS_EVEN_YEAR_CITIES_SOURCE,
  KS_LAB_2024_URL,
  ksEvenYearTermDates,
  mergeKsEvenYearCityHolders,
  parseKs2026CountyCanvassLines,
  parseKsLab2024Html,
  readKsEvenYearCities,
  talliesToKs2026Rows,
} from './ks-even-year-cities.ts';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';

async function syntheticPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  let y = 740;
  for (const line of lines) {
    page.drawText(line, { x: 40, y, size: 10, font });
    y -= 16;
  }
  return new Uint8Array(await doc.save());
}

const SAMPLE_LAB_2024_HTML = `<!doctype html>
<html><body>
  <h1>2024 General Election Other Local Races</h1>
  <h4>Lansing - Mayor (Leavenworth County):</h4><br>
  Anthony McNeill: 3,240*<br>
  Challenger One: 1,910<br>
  Other (write-in): 15<br>
  <h4>Colwich - City Council (Sedgwick County):</h4><br>
  Alice Colwich: 412*<br>
  Bob Colwich (write-in): 39*<br>
  Cara Runnerup: 20<br>
  <h4>Colwich (Sedgwick County) - Mayor:</h4><br>
  Terry Mayor: 510*<br>
  <h4>Pratt - City Council (Pratt County):</h4><br>
  Pat Pratt: 820*<br>
  <h4>Wamego - City Council (Pottawatomie County):</h4><br>
  Sam Wamego: 615*<br>
  <h4>Cawker City - City Council (Mitchell County):</h4><br>
  Jordan Cawker: 188*<br>
  Taylor Cawker: 175*<br>
  <h4>Andale - City Council Unexpired Term (Sedgwick County):</h4><br>
  Riley Unexpired: 210*<br>
  <h4>Paola - City Council (Miami County):</h4><br>
  Low Votes: 2*<br>
  <h4>Russell - City Council Ward 1 (Russell County):</h4><br>
  Tied Alpha: 50*<br>
  Tied Beta: 50<br>
  <h4>Norton - City Council (Norton County):</h4><br>
  Hidden Count: -2*<br>
  <h4>Park City - City Council (Sedgwick County):</h4><br>
  Not Even Year: 300*<br>
  <a href="index.html">Back to election results</a>
</body></html>`;

describe('ks-even-year-cities', () => {
  it('lists all 47 verified Kansas even-year cities including Prairie Village and Ellinwood', () => {
    expect(KS_EVEN_YEAR_CITIES).toHaveLength(47);
    expect(KS_EVEN_YEAR_CITIES.some((c) => c.city === 'Prairie Village')).toBe(true);
    expect(KS_EVEN_YEAR_CITIES.some((c) => c.city === 'Ellinwood')).toBe(true);
    expect(KS_EVEN_YEAR_CITIES.some((c) => c.city === 'Cawker City')).toBe(true);
  });

  it('computes full ISO second-Monday-in-January dates and leaves unsettled cities null', () => {
    expect(ksEvenYearTermDates('two_year_halves', 2024, 'city-council', false)).toEqual({
      termStart: '2025-01-13',
      termEnd: '2027-01-11',
    });
    expect(ksEvenYearTermDates('three_year_thirds', 2024, 'city-council', false)).toEqual({
      termStart: '2025-01-13',
      termEnd: '2028-01-10',
    });
    expect(ksEvenYearTermDates('four_year_council_even_mayor', 2024, 'mayor', false)).toEqual({
      termStart: '2025-01-13',
      termEnd: '2029-01-08',
    });
    expect(ksEvenYearTermDates('four_year_council_even_mayor', 2026, 'mayor', false)).toEqual({
      termStart: '2027-01-11',
      termEnd: '2031-01-13',
    });
    expect(ksEvenYearTermDates('two_year_halves', 2026, 'city-council', false)).toEqual({
      termStart: '2027-01-11',
      termEnd: '2029-01-08',
    });
    expect(ksEvenYearTermDates('three_year_thirds', 2026, 'city-council', false)).toEqual({
      termStart: '2027-01-11',
      termEnd: '2030-01-14',
    });
    expect(ksEvenYearTermDates('not_settled', 2024, 'city-council', false)).toEqual({
      termStart: '2025-01-13',
      termEnd: null,
    });
  });

  it('parses Nov 2024 lab HTML, preserves 2024 mayors and Cawker City, and holds anomalies', () => {
    const rows = parseKsLab2024Html(SAMPLE_LAB_2024_HTML, '2026-12-26');
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Lansing city', 'Mayor', 'Anthony McNeill', '2029-01-08'],
      ['Colwich city', 'City Council', 'Alice Colwich', '2027-01-11'],
      ['Colwich city', 'City Council', 'Bob Colwich', '2027-01-11'],
      ['Colwich city', 'Mayor', 'Terry Mayor', '2027-01-11'],
      ['Pratt city', 'City Council', 'Pat Pratt', '2028-01-10'],
      ['Wamego city', 'City Council', 'Sam Wamego', null],
      ['Cawker City city', 'City Council', 'Jordan Cawker', '2027-01-11'],
      ['Cawker City city', 'City Council', 'Taylor Cawker', '2027-01-11'],
      ['Andale city', 'City Council', 'Riley Unexpired', '2027-01-11'],
    ]);
  });

  it('parses certified Nov 2026 county canvass results and rejects unofficial sheets', () => {
    const johnsonLines = [
      'OFFICIAL FINAL RESULTS',
      'GENERAL ELECTION - NOVEMBER 3, 2026',
      'JOHNSON COUNTY, KANSAS',
      'Prairie Village Mayor',
      'Vote For 1',
      'Candidate Winner 6,410 58.20%',
      'Candidate Runnerup 4,602 41.80%',
      'Total Votes Cast 11,012 100.00%',
    ];
    const pvRows = parseKs2026CountyCanvassLines(
      johnsonLines,
      'Johnson County',
      'https://www.jocoelection.org/sites/default/files/2026-11/GN2026%20Official%20Final%20Results.pdf',
      '2027-01-11',
    );
    expect(pvRows).toHaveLength(1);
    expect(pvRows[0]).toMatchObject({
      unit: {
        state: 'KS',
        kind: 'city',
        name: 'Prairie Village city',
        county: 'Johnson County',
      },
      officeTitle: 'Mayor',
      holder: { full: 'Candidate Winner' },
      termStart: '2027-01-11',
      termEnd: '2031-01-13',
      asOf: '2026-11-03',
    });

    const sedgwickLines = [
      'OFFICIAL RESULTS ELECTION SUMMARY',
      'GENERAL ELECTION - NOVEMBER 3, 2026',
      'SEDGWICK COUNTY, KANSAS',
      'Colwich City Council',
      'Vote For 2',
      'New Member One 380 42.94%',
      'New Member Two 315 35.59%',
      'Runner Up 190 21.47%',
      'Total Votes Cast 885 100.00%',
      'Garden Plain City Council',
      'Vote For 3',
      'Member Alpha 290 28.16%',
      'Member Beta 260 25.24%',
      'Member Gamma 240 23.30%',
      'Member Delta 240 23.30%',
      'Total Votes Cast 1,030 100.00%',
    ];
    const sedgwickRows = parseKs2026CountyCanvassLines(
      sedgwickLines,
      'Sedgwick County',
      'https://www.sedgwickcounty.org/media/74722/2026-general-official-results-election-summary.pdf',
      '2027-01-11',
    );
    // Colwich seats 2 clear winners; Garden Plain holds the 3rd-place tie (240 vs 240) and seats only top 2.
    expect(sedgwickRows.map((r) => [r.unit.name, r.holder?.full, r.termStart, r.termEnd])).toEqual([
      ['Colwich city', 'New Member One', '2027-01-11', '2029-01-08'],
      ['Colwich city', 'New Member Two', '2027-01-11', '2029-01-08'],
      ['Garden Plain city', 'Member Alpha', '2027-01-11', '2029-01-08'],
      ['Garden Plain city', 'Member Beta', '2027-01-11', '2029-01-08'],
    ]);

    // Unofficial results must be rejected (empty or throw).
    expect(() =>
      parseKs2026CountyCanvassLines(
        ['UNOFFICIAL RESULTS', 'Prairie Village Mayor', 'Vote For 1', 'Early Leader 500 100.00%'],
        'Johnson County',
        'https://www.jocoelection.org/unofficial.pdf',
        '2027-01-11',
      ),
    ).toThrow();
  });

  it('transitions cleanly on Jan 11, 2027 while holding before handover and preserving longer 2024 terms', () => {
    const holders2024 = parseKsLab2024Html(SAMPLE_LAB_2024_HTML, '2026-12-26');
    const winners2026 = parseKs2026CountyCanvassLines(
      [
        'OFFICIAL FINAL RESULTS',
        'GENERAL ELECTION - NOVEMBER 3, 2026',
        'Colwich City Council',
        'Vote For 2',
        'New Member One 380 54.68%',
        'New Member Two 315 45.32%',
        'Total Votes Cast 695 100.00%',
      ],
      'Sedgwick County',
      'https://www.sedgwickcounty.org/media/74722/2026-general-official-results-election-summary.pdf',
      KS_2026_HANDOVER_DATE,
    );

    // Before handover: 2024 Colwich holders remain, 2026 winners held.
    const before = mergeKsEvenYearCityHolders(holders2024, winners2026, '2027-01-10');
    expect(
      before
        .filter((r) => r.unit.name === 'Colwich city' && r.officeTitle === 'City Council')
        .map((r) => r.holder?.full),
    ).toEqual(['Alice Colwich', 'Bob Colwich']);

    // On handover day (Jan 11, 2027): Colwich 2026 winners replace Colwich 2024 council;
    // Lansing 2024 mayor (2029-01-08) and Pratt 2024 council (2028-01-10) stay seated.
    const onHandover = mergeKsEvenYearCityHolders(holders2024, winners2026, '2027-01-11');
    expect(
      onHandover
        .filter((r) => r.unit.name === 'Colwich city' && r.officeTitle === 'City Council')
        .map((r) => r.holder?.full),
    ).toEqual(['New Member One', 'New Member Two']);
    expect(
      onHandover.some(
        (r) => r.unit.name === 'Lansing city' && r.holder?.full === 'Anthony McNeill',
      ),
    ).toBe(true);
    expect(
      onHandover.some((r) => r.unit.name === 'Pratt city' && r.holder?.full === 'Pat Pratt'),
    ).toBe(true);
    // Unpublished 2026 city (Cawker City) retains its 2024 rows rather than going blank.
    expect(onHandover.some((r) => r.unit.name === 'Cawker City city')).toBe(true);
  });

  it('streams both 2024 HTML and 2026 official county canvass PDFs via readKsEvenYearCities', async () => {
    const johnsonPdf = await syntheticPdf([
      'OFFICIAL FINAL RESULTS',
      'GENERAL ELECTION NOVEMBER 3, 2026',
      'JOHNSON COUNTY, KANSAS',
      'Prairie Village Mayor',
      'Vote For 1',
      'Winner Village 7,100 60.00%',
      'Other Village 4,733 40.00%',
      'Total Votes Cast 11,833 100.00%',
    ]);
    const feedUrl =
      'https://www.jocoelection.org/sites/default/files/2026-11/GN2026%20Official%20Final%20Results.pdf';
    const { ctx } = tableContext(
      {
        [KS_LAB_2024_URL]: new TextEncoder().encode(SAMPLE_LAB_2024_HTML),
        [feedUrl]: johnsonPdf,
      },
      '2027-01-11T12:00:00Z',
    );
    const read = await readKsEvenYearCities(ctx, {
      canvassFeeds: [{ county: 'Johnson County', url: feedUrl }],
    });
    expect(read.directory).toBe(KS_EVEN_YEAR_CITIES_SOURCE.key);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(
      read.rows.some(
        (r) => r.unit.name === 'Prairie Village city' && r.holder?.full === 'Winner Village',
      ),
    ).toBe(true);
    expect(
      read.rows.some((r) => r.unit.name === 'Lansing city' && r.holder?.full === 'Anthony McNeill'),
    ).toBe(true);
  });

  it('rejects unverified, missing-total, mismatched-total, and split contests on official canvasses', () => {
    const sedgwickUrl =
      'https://www.sedgwickcounty.org/media/74722/2026-general-official-results-election-summary.pdf';

    // Page-break split write-in contest (part 1 lacks Total Votes Cast, part 2 has a mismatched
    // total) must be held, while a fully verified contest on the same canvass is still accepted.
    const splitAndVerifiedLines = [
      'OFFICIAL RESULTS ELECTION SUMMARY',
      'GENERAL ELECTION - NOVEMBER 3, 2026',
      'SEDGWICK COUNTY, KANSAS',
      'Andale Mayor',
      'Vote For 1',
      'Write-In: Jordan Leader 28 58.33%',
      'Write-In: Casey Second 20 41.67%',
      'Andale Mayor',
      'Vote For 1',
      'Write-In: Jordan Leader 15 57.69%',
      'Write-In: Casey Second 11 42.31%',
      'Total Votes Cast 74 100.00%',
      'Garden Plain City Council',
      'Vote For 2',
      'Mismatch One 200 50.00%',
      'Mismatch Two 150 37.50%',
      'Total Votes Cast 400 100.00%',
      'Colwich City Council',
      'Vote For 2',
      'Verified Alpha 380 54.68%',
      'Verified Beta 315 45.32%',
      'Total Votes Cast 695 100.00%',
    ];

    const rows = parseKs2026CountyCanvassLines(
      splitAndVerifiedLines,
      'Sedgwick County',
      sedgwickUrl,
      KS_2026_HANDOVER_DATE,
    );
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Colwich city', 'City Council', 'Verified Alpha'],
      ['Colwich city', 'City Council', 'Verified Beta'],
    ]);

    // Direct call to talliesToKs2026Rows must also refuse any record whose verification !== 'verified'.
    const unverifiedRows = talliesToKs2026Rows(
      [
        {
          tally: {
            contestName: 'Andale Mayor',
            jurisdictionText: 'Sedgwick County',
            districtText: null,
            partyText: null,
            electionLabel: '2026 General Election',
            magnitude: 1,
            candidates: [
              { name: 'Jordan Leader', partyText: null, votes: 43, writeIn: true },
              { name: 'Casey Second', partyText: null, votes: 31, writeIn: true },
            ],
            writeInTotal: 0,
          },
          flags: { unexpired: false, shortTerm: false, special: false },
          printedTotalVotes: null,
          computedTotalVotes: 74,
          verification: 'unverified_no_total',
        },
      ],
      'Sedgwick County',
      sedgwickUrl,
      KS_2026_HANDOVER_DATE,
    );
    expect(unverifiedRows).toEqual([]);
  });

  it('registers all 16 November 2026 county canvass feeds (Johnson, Sedgwick + 14 added counties) and holds unofficial feeds', async () => {
    expect(KS_2026_COUNTY_CANVASS_FEEDS).toHaveLength(16);
    const added = KS_2026_COUNTY_CANVASS_FEEDS.slice(2);
    expect(added).toHaveLength(14);

    const totalExpectedSeats = added.reduce((acc, f) => acc + (f.expectedCitySeats ?? 0), 0);
    const officialExpectedSeats = added
      .filter((f) => f.official !== false)
      .reduce((acc, f) => acc + (f.expectedCitySeats ?? 0), 0);
    expect(totalExpectedSeats).toBe(47);
    expect(officialExpectedSeats).toBe(39);

    const unofficialCounties = added
      .filter((f) => f.official === false)
      .map((f) => f.county)
      .sort();
    expect(unofficialCounties).toEqual([
      'Franklin County',
      'Montgomery County',
      'Pottawatomie County',
    ]);

    // Unofficial feed is skipped cleanly by readKsEvenYearCities without seating uncertified names.
    const unofficialFeed = added.find((f) => f.county === 'Franklin County');
    expect(unofficialFeed).toBeDefined();
    if (!unofficialFeed) return;
    const { ctx } = tableContext(
      {
        [KS_LAB_2024_URL]: new TextEncoder().encode(SAMPLE_LAB_2024_HTML),
      },
      '2027-01-11T12:00:00Z',
    );
    const read = await readKsEvenYearCities(ctx, {
      canvassFeeds: [unofficialFeed],
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.counts.unread).toBe(1);
    }

    // Filters joke/fictitious names and explicitly marks write-in winners in talliesToKs2026Rows.
    const writeInRows = talliesToKs2026Rows(
      [
        {
          tally: {
            contestName: 'Larned City Council',
            jurisdictionText: 'Pawnee County',
            districtText: null,
            partyText: null,
            electionLabel: '2026 General Election',
            magnitude: 1,
            candidates: [
              { name: 'Mickey Mouse', partyText: null, votes: 40, writeIn: true },
              { name: 'Elena Brooks', partyText: null, votes: 25, writeIn: true },
            ],
            writeInTotal: 0,
          },
          flags: { unexpired: false, shortTerm: false, special: false },
          printedTotalVotes: 65,
          computedTotalVotes: 65,
          verification: 'verified',
        },
      ],
      'Pawnee County',
      'https://www.pawneecountykansas.com/example.pdf',
      KS_2026_HANDOVER_DATE,
    );
    expect(writeInRows).toHaveLength(1);
    expect(writeInRows[0]?.holder?.full).toBe('Elena Brooks');
    expect(writeInRows[0]?.quote).toContain('elected by write-in');
  });
});
