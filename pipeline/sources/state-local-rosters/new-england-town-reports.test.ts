import { describe, expect, it } from 'vitest';
import {
  extractNewerTownReportLinks,
  isNewEnglandReportWatchActive,
  isNewEnglandTermActive,
  loadNewEnglandTownReportsRegistry,
  mergeReportWithElectionResult,
  newEnglandTownTermEnd,
  nthTuesdayOfMarch,
  parseNewEnglandElectionEveningResult,
  parseNewEnglandOfficerName,
  parseNewEnglandTownReportPages,
  splitReportColumns,
} from './new-england-town-reports.ts';

describe('New England town reports registry', () => {
  it('loads and validates all 385 town reports, 189 watch list pages, and 12 election-evening results', async () => {
    const registry = await loadNewEnglandTownReportsRegistry();
    expect(registry.reports).toHaveLength(385);
    const byState = { ME: 0, NH: 0, VT: 0 };
    let listPages = 0;
    for (const r of registry.reports) {
      byState[r.state] += 1;
      if (r.list_page_url !== null) listPages += 1;
    }
    expect(byState).toEqual({ ME: 156, NH: 99, VT: 130 });
    expect(listPages).toBe(189);
    expect(registry.election_evening_results).toHaveLength(12);
    expect(registry.watch_window_start_mmdd).toBe('01-15');
  });
});

describe('March-June town-meeting turnover and nightly watch guards', () => {
  it('computes exact state town-meeting expiration dates and hides ended terms', () => {
    expect(nthTuesdayOfMarch(2027, 1)).toBe('2027-03-02');
    expect(nthTuesdayOfMarch(2027, 2)).toBe('2027-03-09');

    expect(newEnglandTownTermEnd('VT', 2027)).toBe('2027-03-02');
    expect(newEnglandTownTermEnd('NH', 2027)).toBe('2027-03-09');
    expect(newEnglandTownTermEnd('ME', 2027, '06-08')).toBe('2027-06-08');
    expect(newEnglandTownTermEnd('ME', 2027)).toBe('2027-03-01');

    // VT 2027 term active on March 1, expired on March 2!
    expect(isNewEnglandTermActive('2027-03-02', '2027-03-01')).toBe(true);
    expect(isNewEnglandTermActive('2027-03-02', '2027-03-02')).toBe(false);
    // NH 2027 term active on March 8, expired on March 9!
    expect(isNewEnglandTermActive('2027-03-09', '2027-03-08')).toBe(true);
    expect(isNewEnglandTermActive('2027-03-09', '2027-03-09')).toBe(false);
    // 2028+ terms stay active right through spring 2027.
    expect(isNewEnglandTermActive('2028-03-07', '2027-06-15')).toBe(true);
  });

  it('activates nightly watch on January 15 and discovers newer annual report links', () => {
    expect(isNewEnglandReportWatchActive('2027-01-14')).toBe(false);
    expect(isNewEnglandReportWatchActive('2027-01-15')).toBe(true);
    expect(isNewEnglandReportWatchActive('2027-06-30')).toBe(true);
    expect(isNewEnglandReportWatchActive('2027-07-01')).toBe(false);

    const html = `
      <ul>
        <li><a href="/files/2025-town-report.pdf">2025 Annual Town Report</a></li>
        <li><a href="/files/2026-town-report.pdf">2026 Annual Town Report</a></li>
        <li><a href="/files/minutes.pdf">Minutes</a></li>
      </ul>
    `;
    const newer = extractNewerTownReportLinks(html, 'https://example.gov/reports/', 2025);
    expect(newer).toEqual([
      {
        url: 'https://example.gov/files/2026-town-report.pdf',
        year: 2026,
        label: '2026 Annual Town Report',
      },
    ]);
  });
});

describe('parseNewEnglandTownReportPages', () => {
  it('enforces heading open/close isolation, rejects spaced letters and undated/appointed rows, preserves suffixes, and holds two-name single seats', () => {
    const text = [
      'ELECTED TOWN OFFICERS',
      '',
      'B O A R D',
      'Select Board',
      'Avery Aldridge, Sr.      2028',
      'Blair Beaumont III       2027',
      'Casey Caldwell           2026',
      'Devon Delaney            Elected 2024',
      'Emery Ellis (Jan-Apr)    2028',
      '',
      'Town Clerk',
      'Finley Foster            2028',
      'Gray Garrison            2028',
      '',
      'Recycling Committee',
      'Treasurer: Harper Hayes  2029',
      '',
      'Town Treasurer',
      'Indigo Ingram            2029',
      '',
      'APPOINTED OFFICIALS',
      'Tax Collector',
      'Jordan Jensen            2029',
    ].join('\n');

    const res = parseNewEnglandTownReportPages([{ pageNumber: 4, text }], {
      state: 'NH',
      town: 'Sampleton town',
      today: '2027-01-20',
    });

    // Avery Aldridge, Sr. (2028) & Blair Beaumont III (2027-03-09) kept; Casey (2026) expired;
    // Devon (start-only Elected 2024) undated; Emery (Jan-Apr) dropped;
    // Town Clerk (two active names Finley & Gray) HELD;
    // Recycling Committee Treasurer Harper Hayes CLOSED and NOT read as Town Treasurer;
    // Indigo Ingram (2029) kept as Town Treasurer; Appointed Tax Collector dropped.
    expect(res.officers.map((o) => [o.office, o.name, o.termEnd])).toEqual([
      ['select-board', 'Avery Aldridge, Sr.', '2028-03-14'],
      ['select-board', 'Blair Beaumont III', '2027-03-09'],
      ['treasurer', 'Indigo Ingram', '2029-03-13'],
    ]);
    expect(res.droppedExpired).toBe(1);
    expect(res.heldAmbiguousSeats).toBe(1);
    expect(res.droppedAppointedOrStopped).toBeGreaterThanOrEqual(2);

    // After NH Town Meeting Day (2027-03-09), Blair's 2027 seat disappears automatically!
    const afterVote = parseNewEnglandTownReportPages([{ pageNumber: 4, text }], {
      state: 'NH',
      town: 'Sampleton town',
      today: '2027-03-10',
    });
    expect(afterVote.officers.map((o) => [o.office, o.name])).toEqual([
      ['select-board', 'Avery Aldridge, Sr.'],
      ['treasurer', 'Indigo Ingram'],
    ]);
  });

  it('splits two-column officer pages before reading and excludes Maine town meeting moderators', () => {
    const rows = [
      {
        y: 10,
        cells: [
          { x0: 40, x1: 140, text: 'Select Board' },
          { x0: 340, x1: 440, text: 'Town Clerk' },
        ],
      },
      {
        y: 24,
        cells: [
          { x0: 40, x1: 220, text: 'Kendall Knight 2028' },
          { x0: 340, x1: 520, text: 'Logan Lane 2029' },
        ],
      },
      {
        y: 38,
        cells: [
          { x0: 40, x1: 220, text: 'Morgan Mercer 2029' },
          { x0: 340, x1: 440, text: 'Town Moderator' },
        ],
      },
      {
        y: 52,
        cells: [
          { x0: 40, x1: 160, text: 'Board of Assessors' },
          { x0: 340, x1: 520, text: 'Noah Nolan 2028' },
        ],
      },
      {
        y: 66,
        cells: [
          { x0: 40, x1: 220, text: 'Owen Ortiz 2028' },
          { x0: 340, x1: 520, text: 'Parker Price 2028' },
        ],
      },
    ];

    const split = splitReportColumns(rows, 612);
    expect(split).toHaveLength(2);

    const parsedMe = parseNewEnglandTownReportPages([{ pageNumber: 2, width: 612, rows }], {
      state: 'ME',
      town: 'Pinehaven town',
      today: '2027-01-20',
    });
    // Moderator is excluded in Maine (30-A M.R.S. 2524)!
    expect(parsedMe.officers.some((o) => o.office === 'moderator')).toBe(false);
    expect(parsedMe.officers.map((o) => [o.office, o.name])).toEqual([
      ['assessor', 'Owen Ortiz'],
      ['select-board', 'Kendall Knight'],
      ['select-board', 'Morgan Mercer'],
      ['town-clerk', 'Logan Lane'],
    ]);
  });

  it('rejects spaced-letter headings and preserves generational suffixes in parseNewEnglandOfficerName', () => {
    expect(parseNewEnglandOfficerName('B O A R D')).toBeNull();
    expect(parseNewEnglandOfficerName('S E L E C T M E N')).toBeNull();
    expect(parseNewEnglandOfficerName('Quinn Quigley, Jr. 2028')).toBe('Quinn Quigley, Jr.');
    expect(parseNewEnglandOfficerName('Riley Reynolds III (2029)')).toBe('Riley Reynolds III');
  });
});

describe('election-evening result parsing and merging', () => {
  it('reads town-meeting evening winners, filters write-in jokes, and replaces expiring report seats', () => {
    const report = parseNewEnglandTownReportPages(
      [
        {
          pageNumber: 3,
          text: [
            'ELECTED TOWN OFFICERS',
            'Select Board',
            'Avery Aldridge     2028',
            'Blair Beaumont     2027',
            'Town Clerk',
            'Casey Caldwell     2027',
          ].join('\n'),
        },
      ],
      { state: 'VT', town: 'Meadowbrook town', today: '2027-03-01' },
    );

    const eveningText = [
      'Select Board - 3 Years (Vote for 1)',
      'Devon Delaney   245 *',
      'Mickey Mouse (Write-In)  12',
      'Scattered  4',
      '',
      'Town Clerk - 3 Years (Vote for 1)',
      'Emery Ellis   290',
    ].join('\n');

    const evening = parseNewEnglandElectionEveningResult(eveningText, {
      state: 'VT',
      voteDate: '2027-03-02',
    });
    expect(evening.map((w) => [w.office, w.name, w.termEnd])).toEqual([
      ['select-board', 'Devon Delaney', '2030-03-05'],
      ['town-clerk', 'Emery Ellis', '2030-03-05'],
    ]);

    const merged = mergeReportWithElectionResult(report.officers, evening, '2027-03-03');
    // Blair & Casey expired on 2027-03-02; Avery continues from report; Devon & Emery added from evening result!
    expect(merged.map((m) => [m.office, m.name, m.source])).toEqual([
      ['select-board', 'Avery Aldridge', 'town_report'],
      ['select-board', 'Devon Delaney', 'election_result'],
      ['town-clerk', 'Emery Ellis', 'election_result'],
    ]);
  });
});
