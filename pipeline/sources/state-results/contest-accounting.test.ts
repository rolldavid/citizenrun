import { describe, expect, it } from 'vitest';
import {
  accountContests,
  auditCanvassParseResult,
  auditResultFileAccounting,
  computeStateLocalMatchReport,
  extractPrintedVoteForContests,
  isExcludedFromLocalMatchRate,
  selectNightlyCanaryFiles,
} from './contest-accounting.ts';
import { parseCountyCanvassLines } from './county-canvass-pdf.ts';

describe('result-file contest accounting', () => {
  it('extracts printed Vote for contests both inline and on the next line while deduplicating continuations', () => {
    const lines = [
      'Cumulative Results Report',
      'OFFICIAL RESULTS - November 3, 2026',
      'Maple Valley Schools Board Member (Vote for 2)',
      'Alice Mercer 500 50.00%',
      'Bob Carter 500 50.00%',
      'Total Votes 1,000',
      'Page 2 of 4',
      'Cedar Grove Schools Board Member',
      '6 Year Term',
      'Vote for Three',
      'Clara Vance 420 60.00%',
      'David Ortiz 280 40.00%',
      'Total Votes 700',
      // Repeated multi-page continuation header for Cedar Grove Schools must not double-count.
      'Page 3 of 4',
      'Cedar Grove Schools Board Member',
      '6 Year Term',
      'Vote for Three',
      // Ballot question with Vote for 1 is tracked as a ballot question, not a candidate contest.
      'County Road Millage Renewal Proposal (Vote for 1)',
      'YES 1,200 60.00%',
      'NO 800 40.00%',
    ];

    const scan = extractPrintedVoteForContests(lines);
    expect(scan.totalPrinted).toBe(2);
    expect(scan.ballotQuestions).toBe(1);
    expect(scan.contests.map((c) => [c.title, c.voteFor])).toEqual([
      ['Maple Valley Schools Board Member', 2],
      ['Cedar Grove Schools Board Member 6 Year Term', 3],
    ]);
  });

  it('passes when printed equals read plus held and flags missing titles to the repair queue when any contest is dropped', () => {
    const lines = [
      'OFFICIAL RESULTS',
      'Pine Ridge Schools Board Member (Vote for 2)',
      'Alice Mercer 600',
      'Bob Carter 400',
      'Total Votes 1,000',
      'Oakwood Township Trustee',
      'Vote for 2',
      'Clara Vance 350',
      'David Ortiz 300',
      'Total Votes 650',
      'City of Riverdale Council',
      'Vote for 3',
      'Evelyn Harper 210',
      'Frank Miller 190',
      'Total Votes 400',
    ];

    const complete = auditResultFileAccounting({
      state: 'MI',
      county: 'Example County',
      sourceId: 'mi-county-pdfs',
      fileUrl: 'https://example.invalid/official.pdf',
      layout: 'dominion_summary',
      lines,
      readTitles: ['Pine Ridge Schools Board Member', 'Oakwood Township Trustee'],
      heldTitles: ['City of Riverdale Council'],
    });
    expect(complete.status).toBe('ok');
    expect(complete.needsRepair).toBe(false);
    expect(complete.printed).toBe(3);
    expect(complete.read).toBe(2);
    expect(complete.held).toBe(1);
    expect(complete.missingTitles).toEqual([]);
    expect(complete.repairQueueEntry).toBeNull();

    // Simulate a parser that silently dropped Oakwood Township Trustee.
    const broken = auditResultFileAccounting({
      state: 'MI',
      county: 'Example County',
      sourceId: 'mi-county-pdfs',
      fileUrl: 'https://example.invalid/official.pdf',
      layout: 'dominion_summary',
      lines,
      readTitles: ['Pine Ridge Schools Board Member'],
      heldTitles: ['City of Riverdale Council'],
    });
    expect(broken.status).toBe('repair_queue');
    expect(broken.needsRepair).toBe(true);
    expect(broken.missingCount).toBe(1);
    expect(broken.missingTitles).toEqual(['Oakwood Township Trustee']);
    expect(broken.repairQueueEntry).toMatchObject({
      state: 'MI',
      county: 'Example County',
      printed: 3,
      read: 1,
      held: 1,
      missingTitles: ['Oakwood Township Trustee'],
    });
  });

  it('audits structured feeds and integrates directly with parseCountyCanvassLines', () => {
    const feedAudit = auditResultFileAccounting({
      state: 'NJ',
      county: 'Mercer County',
      sourceId: 'clarity-enr',
      layout: 'clarity_json',
      feedContestTitles: [
        'Trenton City Council Ward North',
        'Princeton Borough Council',
        'County Open Space Referendum',
      ],
      readTitles: ['Trenton City Council Ward North'],
      heldTitles: [],
    });
    expect(feedAudit.needsRepair).toBe(true);
    expect(feedAudit.printed).toBe(2);
    expect(feedAudit.missingTitles).toEqual(['Princeton Borough Council']);

    const canvassLines = [
      'Cumulative Results',
      'OFFICIAL RESULTS - November 3, 2026',
      'Page 1 of 2',
      'Northwood Area Schools Board Member (Vote for 2)',
      'Choice Party Election Day AV Counting Early Voting Total',
      'Alice Mercer 200 100 50 350 50.00%',
      'Bob Carter 200 100 50 350 50.00%',
      'Total Votes 400 200 100 700 100.00%',
      'Page 2 of 2',
      'Southwood Area Schools Board Member',
      'Vote for 2',
      'Choice Party Election Day AV Counting Early Voting Total',
      'Clara Vance 150 75 25 250 50.00%',
      'David Ortiz 150 75 25 250 50.00%',
      'Total Votes 300 150 50 500 100.00%',
    ];
    const parsed = parseCountyCanvassLines(canvassLines, {
      state: 'MI',
      sourceId: 'mi-county-pdfs',
      jurisdictionText: 'Example County',
      requirePrintedTotal: true,
    });
    expect(parsed.accounting?.status).toBe('ok');
    expect(parsed.accounting?.needsRepair).toBe(false);
    expect(parsed.accounting?.printed).toBe(2);
    expect(parsed.accounting?.read).toBe(2);
    expect(parsed.accounting?.missingTitles).toEqual([]);

    const accounting = auditCanvassParseResult(canvassLines, parsed, {
      state: 'MI',
      county: 'Example County',
      sourceId: 'mi-county-pdfs',
    });
    expect(accounting.status).toBe('ok');
    expect(accounting.printed).toBe(2);
    expect(accounting.read).toBe(2);
    expect(accounting.held).toBe(0);
    expect(accounting.missingTitles).toEqual([]);

    // Does not trigger false alarms when term subtitles are normalized or extra non-Vote-for contests are parsed.
    const noFalseAlarm = accountContests({
      state: 'MI',
      county: 'Example County',
      sourceId: 'mi-county-pdfs',
      layout: 'dominion',
      lines: [
        'Cedar Grove Schools Board Member',
        '6 Year Term',
        'Vote for 2',
        'Clara Vance 420 60.00%',
        'Total Votes 700',
      ],
      readTitles: ['Cedar Grove Schools Board Member', 'County Clerk'],
      heldTitles: [],
    });
    expect(noFalseAlarm.status).toBe('ok');
    expect(noFalseAlarm.needsRepair).toBe(false);
    expect(noFalseAlarm.missingTitles).toEqual([]);
  });

  it('excludes ballot questions, judicial retentions, and state/federal contests from local match rate and reports top 20 unmatched local titles', () => {
    expect(isExcludedFromLocalMatchRate('President and Vice President of the United States')).toBe(
      true,
    );
    expect(isExcludedFromLocalMatchRate('Representative in Congress District 3')).toBe(true);
    expect(isExcludedFromLocalMatchRate('Governor and Lieutenant Governor')).toBe(true);
    expect(isExcludedFromLocalMatchRate('State Senator District 14')).toBe(true);
    expect(isExcludedFromLocalMatchRate('Judicial Retention - Circuit Judge Alice Smith')).toBe(
      true,
    );
    expect(isExcludedFromLocalMatchRate('Shall Judge Jordan Lee be retained in office?')).toBe(
      true,
    );
    expect(isExcludedFromLocalMatchRate('School Bond Proposal 2026')).toBe(true);
    expect(isExcludedFromLocalMatchRate('Local Question', ['YES', 'NO'])).toBe(true);
    expect(isExcludedFromLocalMatchRate('Borough of Riverview Council Member')).toBe(false);
    expect(isExcludedFromLocalMatchRate('Township Committee - Maplewood Township')).toBe(false);

    // Build 25 distinct unmatched local titles + 10 matched local titles + 4 excluded non-local contests.
    const unmatchedContests = Array.from({ length: 25 }, (_, idx) => {
      const copies = idx === 0 ? 5 : idx === 1 ? 3 : 1;
      return Array.from({ length: copies }, () => ({
        contestName: `Unmatched Municipal Office ${String(idx + 1).padStart(2, '0')}`,
        matchedOfficeKey: null,
      }));
    }).flat();
    const matchedContests = Array.from({ length: 10 }, (_, idx) => ({
      contestName: `Matched Township Council ${String(idx + 1)}`,
      matchedOfficeKey: `nj-township-${String(idx + 1)}-council`,
    }));
    const excludedContests = [
      { contestName: 'U.S. Senator', matchedOfficeKey: 'us-senate-nj' },
      { contestName: 'State Assembly District 12', matchedOfficeKey: 'nj-state-seat' },
      { contestName: 'Public Question No. 1', matchedOfficeKey: null, choices: ['YES', 'NO'] },
      {
        contestName: 'Retention of Justice Morgan Ray',
        matchedOfficeKey: null,
        choices: ['RETAIN', 'DO NOT RETAIN'],
      },
    ];

    const report = computeStateLocalMatchReport({
      state: 'NJ',
      contests: [...matchedContests, ...unmatchedContests, ...excludedContests],
    });

    expect(report.excludedNonLocal).toBe(4);
    expect(report.matched).toBe(10);
    expect(report.unmatched).toBe(unmatchedContests.length);
    expect(report.localTotal).toBe(10 + unmatchedContests.length);
    expect(report.matchPercent).toBe(Math.round((10 / (10 + unmatchedContests.length)) * 100));
    expect(report.warnBelowThreshold).toBe(true);
    expect(report.topUnmatchedTitles).toHaveLength(20);
    expect(report.topUnmatchedTitles[0]).toEqual({
      title: 'Unmatched Municipal Office 01',
      normalizedTitle: 'unmatched municipal office 01',
      count: 5,
    });
    expect(report.topUnmatchedTitles[1]).toEqual({
      title: 'Unmatched Municipal Office 02',
      normalizedTitle: 'unmatched municipal office 02',
      count: 3,
    });
  });

  it('selects one newest canary file per state and layout for nightly checks', () => {
    const selected = selectNightlyCanaryFiles([
      {
        state: 'MI',
        layout: 'dominion_sov',
        sourceId: 'mi-county-pdfs',
        electionDate: '2024-11-05',
        url: 'https://example.invalid/mi-sov-2024.pdf',
      },
      {
        state: 'MI',
        layout: 'dominion_sov',
        sourceId: 'mi-county-pdfs',
        electionDate: '2026-11-03',
        url: 'https://example.invalid/mi-sov-2026.pdf',
      },
      {
        state: 'MI',
        layout: 'hart_cumulative',
        sourceId: 'mi-county-pdfs',
        electionDate: '2026-11-03',
        url: 'https://example.invalid/mi-cum-2026.pdf',
      },
      {
        state: 'NJ',
        layout: 'clarity_json',
        sourceId: 'clarity-enr',
        electionDate: '2025-11-04',
        url: 'https://example.invalid/nj-2025.json',
      },
    ]);

    expect(selected).toEqual([
      {
        state: 'MI',
        layout: 'dominion_sov',
        sourceId: 'mi-county-pdfs',
        electionDate: '2026-11-03',
        url: 'https://example.invalid/mi-sov-2026.pdf',
      },
      {
        state: 'MI',
        layout: 'hart_cumulative',
        sourceId: 'mi-county-pdfs',
        electionDate: '2026-11-03',
        url: 'https://example.invalid/mi-cum-2026.pdf',
      },
      {
        state: 'NJ',
        layout: 'clarity_json',
        sourceId: 'clarity-enr',
        electionDate: '2025-11-04',
        url: 'https://example.invalid/nj-2025.json',
      },
    ]);
  });
});
