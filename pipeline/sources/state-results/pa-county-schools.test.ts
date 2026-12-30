import { describe, expect, it } from 'vitest';
import {
  PA_EXCLUDED_CANVASS_COUNTIES,
  PA_OFFICIAL_COUNTY_PDFS,
  paCountyPdfEntriesForDate,
  paCountyPdfEntryFromStored,
  paCountySchoolPdfResults,
  parsePaCountySummaryLines,
} from './pa-county-schools.ts';

describe('pa-county-results', () => {
  it('registers verified 2023 and 2025 PA county PDFs while excluding Wyoming County and unofficial files', async () => {
    const dates = await paCountySchoolPdfResults.listDates({} as never);
    expect(dates).toEqual(['2023-11-07', '2025-11-04']);
    expect(PA_OFFICIAL_COUNTY_PDFS.length).toBeGreaterThanOrEqual(60);
    expect(PA_EXCLUDED_CANVASS_COUNTIES.has('Wyoming')).toBe(true);

    for (const entry of PA_OFFICIAL_COUNTY_PDFS) {
      expect(entry.county).not.toMatch(/wyoming/iu);
      expect(entry.url).toMatch(/^https:\/\//u);
      expect(entry.url.toLowerCase()).not.toContain('unofficial');
      expect(paCountyPdfEntryFromStored({ url: entry.url, objectKey: '', date: entry.date })).toBe(
        entry,
      );
    }

    expect(paCountyPdfEntriesForDate('2023-11-07').length).toBeGreaterThan(25);
    expect(paCountyPdfEntriesForDate('2025-11-04').length).toBeGreaterThan(25);
  });

  it('accepts valid PA county summary reports with Statement of Votes Cast header and voting-mode columns', () => {
    // Bucks/Lycoming-style PA summary report: Statement of Votes Cast header + voting-mode column
    // header without leading "Candidate" token.
    const lines = [
      'Official Results - November 7, 2023',
      'Statement of Votes Cast',
      'Lycoming County',
      'TOTAL VOTE % Election Day Mail-In Provisional',
      'School Director - Williamsport Area SD - 4 Year Term',
      'Vote For 4',
      'Alice Mercer (REP) 1,240 28.50% 900 320 20',
      'Brian Patel (DEM) 1,110 25.52% 700 400 10',
      'Carla Gomez (REP) 1,050 24.14% 780 260 10',
      'Devon Brooks (DEM) 950 21.84% 600 340 10',
      'Total Votes 4,350 100.00% 2,980 1,320 50',
    ];
    const parsed = parsePaCountySummaryLines(lines, {
      county: 'Lycoming County',
      date: '2023-11-07',
    });
    expect(parsed.tallies).toHaveLength(1);
    expect(parsed.tallies[0]?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Alice Mercer', 1240],
      ['Brian Patel', 1110],
      ['Carla Gomez', 1050],
      ['Devon Brooks', 950],
    ]);
  });

  it('guards Wayne County total calculation when first column equals the sum of channel columns', () => {
    // Dominion header defaults totalPos to last, yet rows print [Total, Election Day, Mail-In, Provisional, %].
    const lines = [
      'Official Election Results',
      'Dominion Voting Systems',
      'Wayne County, Pennsylvania',
      'School Director - Wallenpaupack Area SD',
      'Vote For 4',
      'Alice Mercer (REP) 1,240 900 328 12 29.52%',
      'Brian Patel (DEM) 1,100 720 370 10 26.19%',
      'Carla Gomez (REP) 960 650 300 10 22.86%',
      'Devon Brooks (DEM) 900 600 292 8 21.43%',
      'Total Votes 4,200 2,870 1,290 40 100.00%',
    ];
    const parsed = parsePaCountySummaryLines(lines, {
      county: 'Wayne County',
      date: '2023-11-07',
    });
    expect(parsed.tallies).toHaveLength(1);
    // Must take 1,240 (first column = 900 + 328 + 12), NOT 12 (Provisional last column).
    expect(parsed.tallies[0]?.candidates[0]).toMatchObject({
      name: 'Alice Mercer',
      votes: 1240,
    });
    expect(parsed.contests[0]?.verification).toBe('verified');
  });

  it('withholds contests where parsed winners contain Township, Borough, or Ward', () => {
    const lines = [
      'Official Results',
      '2025 Municipal Election',
      'Candidate Total Vote %',
      'School Director - Tunkhannock Area SD',
      'Vote For 4',
      'Tunkhannock Township 412 38.98%',
      'Meshoppen Borough 310 29.33%',
      'First Ward 215 20.34%',
      'Alice Mercer 120 11.35%',
      'Total Votes 1,057 100.00%',
    ];
    const parsed = parsePaCountySummaryLines(lines, {
      county: 'Susquehanna County',
      date: '2025-11-04',
    });
    expect(parsed.tallies).toEqual([]);
    expect(parsed.withheld.some((w) => w.verification === 'withheld_suspicious_winner')).toBe(true);
  });
});
