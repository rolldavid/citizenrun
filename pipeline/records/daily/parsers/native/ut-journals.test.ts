import { describe, expect, it } from 'vitest';
import { UT_JOURNALS_LISTING_URL, parseRollCalls, parseUtJournalLinks } from './ut-journals.ts';
import { nativeContext, syntheticRoster } from './native.test-helpers.ts';

const SESSIONS = [
  { id: 'sess-ut-2026', identifier: '2026', start: '2026-01-20', end: '2026-03-06' },
];

const ROSTER = syntheticRoster('ut', {
  'ut-house': [
    { id: '1', name: 'Clara Alden', familyName: 'Alden' },
    { id: '2', name: 'Devon Bramwell-Pike', familyName: 'Bramwell-Pike' },
    { id: '3', name: 'Hannah Corwin', familyName: 'Corwin' },
  ],
  'ut-senate': [
    { id: '4', name: 'Eliot Davenport', familyName: 'Davenport' },
    { id: '5', name: 'Nora Ellery', familyName: 'Ellery' },
    { id: '6', name: 'Owen Fairfax', familyName: 'Fairfax' },
  ],
});

describe('Utah journal PDF roll-call parser (ut-journals)', () => {
  it('extracts official House and Senate journal PDF links from journal.asp', () => {
    const html = `<html><body>
      <a href="/interim/2026/pdf/2026GS_Journal.pdf">Certified Senate Journal 2026 (PDF)</a>
      <a href="/interim/2025/pdf/00003707.pdf">Certified House Journal 2025 (PDF)</a>
      <a href="/interim/2020/pdf/00003554.pdf">Certified House Journal 2020 (PDF)</a>
      <a href="https://example.invalid/2026.pdf">Certified House Journal 2026 (PDF)</a>
    </body></html>`;
    expect(parseUtJournalLinks(html, UT_JOURNALS_LISTING_URL, 2025)).toEqual([
      {
        url: 'https://le.utah.gov/interim/2026/pdf/2026GS_Journal.pdf',
        chamber: 'senate',
        year: 2026,
        label: 'Certified Senate Journal 2026 (PDF)',
      },
      {
        url: 'https://le.utah.gov/interim/2025/pdf/00003707.pdf',
        chamber: 'house',
        year: 2025,
        label: 'Certified House Journal 2025 (PDF)',
      },
    ]);
  });

  it('parses House and Senate journal roll calls including split hyphenated names', () => {
    const housePdf = [
      '10\tHOUSE JOURNAL\tDay 3',
      'Day 3\tWednesday, January 22, 2026',
      'H.B. 56\t, SYNTHETIC WATER STANDARDS, Representative C. Alden, was read the third time.',
      'H.B. 56\tpassed on the following roll call:',
      'Yeas, 2; Nays, 0; Absent or not voting, 1.',
      'Voting in the affirmative were:',
      'Representatives',
      'Alden C.\tBramwell\t−\tPike D.',
      'Absent or not voting was:',
      'Corwin H.',
      'H.B. 56 was signed by the Speaker and transmitted to the Senate.',
    ].join('\n');

    const senatePdf = [
      '50\tSENATE JOURNAL\tDay 4',
      'Day 4\tThursday, January 23, 2026',
      'S.B. 12\t, SYNTHETIC TRANSIT ACT, Senator E. Davenport, was read the third time.',
      'The bill failed on the following roll call:',
      'Yeas, 1; Nays, 1; Absent, 1.',
      'Voting in the affirmative was:\tSenator',
      'Davenport, E.',
      'Voting in the negative was:\tSenator',
      'Ellery, N.',
      'Absent was:\tSenator',
      'Fairfax, O.',
      'MISCELLANEOUS BUSINESS',
    ].join('\n');

    const res = parseRollCalls(
      [
        { url: 'https://le.utah.gov/interim/2026/pdf/house.pdf#house', body: housePdf },
        { url: 'https://le.utah.gov/interim/2026/pdf/2026GS_Journal.pdf#senate', body: senatePdf },
      ],
      nativeContext({ roster: ROSTER, sessions: SESSIONS }),
    );

    expect(res.reports).toEqual([]);
    expect(res.rows.opencivicdata_voteevent).toHaveLength(2);
    expect(res.rows.opencivicdata_voteevent[0]).toMatchObject({
      start_date: '2026-01-22',
      result: 'pass',
    });
    expect(res.rows.opencivicdata_voteevent[1]).toMatchObject({
      start_date: '2026-01-23',
      result: 'fail',
    });
    expect(res.rows.opencivicdata_personvote).toHaveLength(6);
  });

  it('holds back tally mismatches and skips non-official hosts', () => {
    const mismatchPdf = [
      'Day 5\tFriday, January 24, 2026',
      'H.B. 57 passed on the following roll call:',
      'Yeas, 3; Nays, 0; Absent, 0.',
      'Voting in the affirmative were:',
      'Representatives',
      'Alden C.',
      'MISCELLANEOUS BUSINESS',
    ].join('\n');

    const res = parseRollCalls(
      [
        { url: 'https://example.invalid/journal.pdf#house', body: mismatchPdf },
        { url: 'https://le.utah.gov/interim/2026/pdf/house2.pdf#house', body: mismatchPdf },
      ],
      nativeContext({ roster: ROSTER, sessions: SESSIONS }),
    );

    expect(res.counts['unofficial_host_skipped']).toBe(1);
    expect(res.reports).toHaveLength(1);
    expect(res.reports[0]?.reason).toBe('tally_mismatch');
  });
});
