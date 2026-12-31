import { describe, expect, it } from 'vitest';
import {
  SOURCE,
  TX_MAY_2026_COUNTY_FILES,
  TX_MAY_2026_DISTRICT_CONTESTS,
  TX_MAY_2026_ELECTION_DATE,
  evaluateTxMay2026Certification,
  isTxMay2026NewDistrictContest,
  isTxSpecialDistrictContest,
  parseTxMay2026CanvassLines,
  parseTxMay2026CanvassPdf,
} from './tx-may-2026-districts.ts';

describe('tx-may-2026-districts', () => {
  it('catalogs all six official county canvass files and all 43 May 2, 2026 district contests', () => {
    expect(TX_MAY_2026_ELECTION_DATE).toBe('2026-05-02');
    expect(TX_MAY_2026_COUNTY_FILES).toHaveLength(6);
    expect(TX_MAY_2026_COUNTY_FILES.map((f) => f.county)).toEqual([
      'Montgomery',
      'Hays',
      'Galveston',
      'Collin',
      'Waller',
      'Tarrant',
    ]);
    expect(TX_MAY_2026_DISTRICT_CONTESTS).toHaveLength(43);

    const newDistricts = TX_MAY_2026_DISTRICT_CONTESTS.filter((c) => c.isNewDistrict);
    expect(newDistricts).toHaveLength(13);
    expect(newDistricts.reduce((sum, c) => sum + c.seatsOnBallot, 0)).toBe(62);

    const zeroVote = TX_MAY_2026_DISTRICT_CONTESTS.filter((c) => c.zeroVotesCast);
    expect(zeroVote.map((c) => c.board)).toEqual(['Golden Ranch MUD']);
  });

  it('enforces Galveston Official-only certification even when Election Night Tally appears beside Official Results', () => {
    expect(
      evaluateTxMay2026Certification(
        'Galveston County May 2, 2026\nElection Night Tally\nOfficial Results\nCumulative Results Report',
        'Galveston',
      ),
    ).toEqual({ accepted: true, certified: true, reason: 'certified_official' });

    expect(
      evaluateTxMay2026Certification(
        'Galveston County May 2, 2026\nElection Night Tally\nCumulative Results Report',
        'Galveston',
      ),
    ).toEqual({ accepted: false, certified: false, reason: 'rejected_election_night' });

    expect(
      evaluateTxMay2026Certification(
        'Galveston County May 2, 2026\nUNOFFICIAL RESULTS\nOfficial Results',
        'Galveston',
      ),
    ).toEqual({ accepted: false, certified: false, reason: 'rejected_unofficial' });
  });

  it('parses Galveston Official Results with Election Night Tally co-header and skips propositions', () => {
    const lines = [
      'Galveston County, Texas',
      'Cumulative Results Report - Election Night Tally - Official Results',
      'May 2, 2026 Joint Election',
      'Summary Results Report',
      'Galveston County Consolidated Drainage District, Positions 3 and 4',
      'Vote For 2',
      'TOTAL VOTE %',
      'Alex Sample 412 34.16%',
      'Morgan Example 389 32.26%',
      'Casey Fiction 210 17.41%',
      'Jordan Mock 195 16.17%',
      'Total Votes Cast 1,206 100.00%',
      'Contest Totals 1,206',
      'Galveston County MUD 69 Proposition A',
      'Vote For 1',
      'TOTAL VOTE %',
      'FOR 15 88.24%',
      'AGAINST 2 11.76%',
      'Total Votes Cast 17 100.00%',
      'Contest Totals 17',
    ];
    const parsed = parseTxMay2026CanvassLines(lines, { county: 'Galveston' });
    expect(parsed.status).toBe('ok');
    expect(parsed.tallies).toHaveLength(1);
    expect(parsed.tallies[0]?.contestName).toContain(
      'Galveston County Consolidated Drainage District',
    );
    expect(parsed.tallies[0]?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Alex Sample', 412],
      ['Casey Fiction', 210],
      ['Jordan Mock', 195],
      ['Morgan Example', 389],
    ]);
  });

  it('withholds Golden Ranch MUD zero-vote contests and separates the 13 new districts', () => {
    const lines = [
      'Collin County, Texas - Official Results',
      'Summary Results Report - May 2, 2026',
      'Seis Lagos Utility District Director',
      'Vote For 2',
      'TOTAL VOTE %',
      'Taylor Fiction 245 45.97%',
      'Riley Example 198 37.15%',
      'Jamie Sample 90 16.89%',
      'Total Votes Cast 533 100.00%',
      'Contest Totals 533',
      'Golden Ranch MUD Director',
      'Vote For 5',
      'TOTAL VOTE %',
      'Robin Zero 0 0.00%',
      'Avery Zero 0 0.00%',
      'Total Votes Cast 0 0.00%',
      'Contest Totals 0',
      'Bainbridge MUD Director',
      'Vote For 5',
      'TOTAL VOTE %',
      'Drew Newboard 12 52.17%',
      'Quinn Newboard 11 47.83%',
      'Total Votes Cast 23 100.00%',
      'Contest Totals 23',
    ];
    const parsed = parseTxMay2026CanvassLines(lines, { county: 'Collin' });
    expect(parsed.status).toBe('ok');
    expect(parsed.tallies.map((t) => t.contestName)).toEqual([
      expect.stringContaining('Seis Lagos Utility District Director'),
    ]);
    expect(parsed.newDistrictTallies.map((t) => t.contestName)).toEqual([
      'Bainbridge MUD Director',
    ]);
    expect(parsed.withheld.map((w) => [w.contestName, w.reason])).toEqual([
      ['Golden Ranch MUD Director', 'no_votes_cast'],
      ['Bainbridge MUD Director', 'new_district_pending_unit'],
    ]);
    expect(isTxMay2026NewDistrictContest('Golden Ranch MUD Director')).toBe(true);
    expect(isTxMay2026NewDistrictContest('Bainbridge MUD Director')).toBe(true);
    expect(isTxMay2026NewDistrictContest('Seis Lagos Utility District Director')).toBe(false);
  });

  it('parses Hays and Montgomery contested district races and detects Waller scans gracefully', async () => {
    const haysLines = [
      'Hays County Official Results',
      'Summary Results Report',
      'Headwaters MUD Director',
      'Vote For 3',
      'TOTAL VOTE %',
      'Pat Winner 510 28.57%',
      'Sam Winner 490 27.45%',
      'Lee Winner 475 26.61%',
      'Chris Runnerup 310 17.37%',
      'Total Votes Cast 1,785 100.00%',
      'Contest Totals 1,785',
      'City of Buda Mayor',
      'Vote For 1',
      'TOTAL VOTE %',
      'Morgan Mayor 900 100.00%',
      'Total Votes Cast 900 100.00%',
      'Contest Totals 900',
    ];
    const hays = parseTxMay2026CanvassLines(haysLines, { county: 'Hays' });
    expect(hays.status).toBe('ok');
    expect(hays.tallies).toHaveLength(1);
    expect(hays.skippedNonDistrict).toBe(1);
    expect(isTxSpecialDistrictContest('Headwaters MUD Director')).toBe(true);
    expect(isTxSpecialDistrictContest('City of Buda Mayor')).toBe(false);

    // Empty extracted lines (image-only scan like Waller's copy) yield scan_ocr_needed cleanly.
    const wallerScan = parseTxMay2026CanvassLines([], { county: 'Waller' });
    expect(wallerScan.status).toBe('scan_ocr_needed');
    expect(wallerScan.tallies).toEqual([]);

    // Non-PDF bytes throw ResultsFormatError in parseTxMay2026CanvassPdf.
    await expect(
      parseTxMay2026CanvassPdf(new Uint8Array([1, 2, 3, 4]), { county: 'Waller' }),
    ).rejects.toThrow('expected PDF bytes');

    // StateResultsSource lists the May 2, 2026 date and all 6 official export URLs.
    expect(await SOURCE.listDates({} as Parameters<typeof SOURCE.listDates>[0])).toEqual([
      '2026-05-02',
    ]);
    expect(SOURCE.expectedExportUrls?.('2026-05-02')).toHaveLength(6);
    expect(SOURCE.expectedExportUrls?.('2026-11-03')).toEqual([]);
  });
});
