import { describe, expect, it } from 'vitest';
import {
  SOURCE_IDS,
  WY_GENERAL_ELECTION_DATE,
  WY_OPEN_HOST_CANVASS_FILES,
  WY_OWNER_SAVE_ONLY_COUNTIES,
  isWyTwoYearUnexpiredTitle,
  parseWyCountyCanvassLines,
  wyNovemberCanvass,
  wyTermStartForContest,
  wyUnnamedWriteInSeatCount,
} from './wy-november-canvass.ts';

describe('wy-november-canvass', () => {
  it('registers only the three open-host Wyoming counties and never contacts Revize or duplicate counties', () => {
    expect(SOURCE_IDS).toEqual(['wy-november-canvass']);
    expect(wyNovemberCanvass.id).toBe('wy-november-canvass');
    expect(wyNovemberCanvass.state).toBe('WY');
    expect(wyNovemberCanvass.countyScoped).toBe(true);
    expect(wyNovemberCanvass.severalPerDate).toBe(true);

    expect(WY_OPEN_HOST_CANVASS_FILES.map((s) => s.county)).toEqual([
      'Big Horn',
      'Park',
      'Niobrara',
    ]);
    expect(WY_OWNER_SAVE_ONLY_COUNTIES.map((s) => s.county)).toEqual([
      'Crook',
      'Sheridan',
      'Sweetwater',
    ]);
    const urls = wyNovemberCanvass.expectedExportUrls?.(WY_GENERAL_ELECTION_DATE) ?? [];
    expect(urls).toHaveLength(3);
    for (const url of urls) {
      expect(url).not.toMatch(
        /revize|crookcounty|sheridancountywy|sweetwatercountywy|fremont|johnson|albany/iu,
      );
    }
  });

  it('parses official county canvass summaries, holds unnamed write-in winners open, and keeps 2YR seats distinct', () => {
    const lines = [
      'Summary Results Report',
      'OFFICIAL RESULTS',
      'Big Horn County General Election Summary',
      'November 3, 2026',
      'Page 1 of 2',
      'COUNTY SHERIFF',
      'Vote For 1',
      'TOTAL VOTE %',
      'REP Jordan Ellis 3,200 98.46%',
      'Write-In Totals 50 1.54%',
      'Total Votes Cast 3,250 100.00%',
      'Contest Totals 3,300',
      'TOWN OF BURLINGTON COUNCIL',
      'Vote For 2',
      'TOTAL VOTE %',
      'NP Morgan Hale 110 55.00%',
      'NP Taylor Finch 80 40.00%',
      'Write-In Totals 10 5.00%',
      'Total Votes Cast 200 100.00%',
      'Contest Totals 210',
      'Page 2 of 2',
      'Summary Results Report',
      'OFFICIAL RESULTS',
      'Big Horn County General Election Summary',
      'TOWN OF BURLINGTON COUNCIL 2YR',
      'Vote For 1',
      'TOTAL VOTE %',
      'NP Casey Nolan 25 25.00%',
      'Write-In Totals 75 75.00%',
      'Total Votes Cast 100 100.00%',
      'Contest Totals 105',
    ];

    const report = parseWyCountyCanvassLines(lines, 'Big Horn');
    expect(report.withheld).toHaveLength(0);
    expect(report.tallies).toHaveLength(3);
    expect(report.openWriteInSeats).toBe(1);

    const fourYear = report.tallies.find((t) => t.contestName === 'TOWN OF BURLINGTON COUNCIL');
    const twoYear = report.tallies.find((t) => t.contestName === 'TOWN OF BURLINGTON COUNCIL 2YR');
    expect(fourYear).toBeDefined();
    expect(twoYear).toBeDefined();
    expect(fourYear?.holdWinner).toBeUndefined();
    // Unnamed write-in total (75) exceeds the named candidate (25): seat stays open, never invented.
    expect(twoYear?.holdWinner).toBe(true);
    expect(twoYear ? wyUnnamedWriteInSeatCount(twoYear) : 0).toBe(1);
    expect(isWyTwoYearUnexpiredTitle('TOWN OF BURLINGTON COUNCIL 2YR')).toBe(true);
    expect(isWyTwoYearUnexpiredTitle('TOWN OF BURLINGTON COUNCIL')).toBe(false);
  });

  it('assigns statutory term starts for school/college (Dec 1), county/city (first Monday in Jan), and leaves special districts open', () => {
    expect(wyTermStartForContest('BIG HORN CO SCH DIST 1 TRUSTEE AT LARGE', 2026)).toBe(
      '2026-12-01',
    );
    expect(wyTermStartForContest('NWC TRUSTEE SUBDISTRICT A - POWELL', 2026)).toBe('2026-12-01');
    expect(wyTermStartForContest('COUNTY SHERIFF', 2026)).toBe('2027-01-04');
    expect(wyTermStartForContest('TOWN OF BASIN MAYOR', 2026)).toBe('2027-01-04');
    expect(wyTermStartForContest('FIRE PROTECTION DIST 1 DIRECTOR', 2026)).toBeNull();
  });
});
