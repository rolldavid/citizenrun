// Statute cases (D-967, D-969) for the 2029 regular biennial school election, worked by hand from
// C.R.S. 1-4-803, 1-4-1102 and 1-1-106; no 2029 calendar is published. The election is Tuesday,
// 6 November 2029 (the first Tuesday in November, C.R.S. 22-31-104(1)). Ninety days before is
// Wednesday, 8 August; sixty-seven days before is Friday, 31 August. Sixty-four days before is
// Monday, 3 September 2029, Labor Day, so the write-in affidavit is due the prior business day,
// Friday, 31 August (C.R.S. 1-1-106(5)).
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

const ELECTION = { date: '2029-11-06', kind: 'general', party: null } as const;

const PETITION =
  '(b) A person who desires to be a candidate for the office of school director may not circulate the nomination petition for signatures prior to ninety days before the election. … (2) The nomination petition must be filed no later than sixty-seven days before the election date.';
const WRITE_IN =
  '(2) In a nonpartisan election, the affidavit of intent shall be filed by the close of business on the sixty-fourth day before the election. … the period is shortened to and ends on the prior business day that is not a Saturday, Sunday, or legal holiday';

const cases: readonly StatuteCase[] = [
  {
    id: 'co-2029-coordinated-schoolBoard-petition-statute',
    office: SCHOOL_BOARD,
    contest: ELECTION,
    expect: [
      {
        track: 'nonpartisan',
        petitionOpens: '2029-08-08',
        petitionDue: '2029-08-31',
        closesOn: '2029-08-31',
      },
    ],
    quote: PETITION,
    statute_case: true,
  },
  {
    id: 'co-2029-coordinated-schoolBoard-write-in-statute',
    office: SCHOOL_BOARD,
    contest: ELECTION,
    expect: [{ track: 'write_in', closesOn: '2029-08-31' }],
    quote: WRITE_IN,
    statute_case: true,
  },
];

export const fixture: RulesFixture = {
  state: 'CO',
  source: {
    title: 'Colorado Revised Statutes 2026, Title 1 - Elections',
    url: 'https://olls.info/crs/crs2026-title-01.pdf',
    retrievedOn: '2026-12-07',
    sha256: '2b923b02bcffa15735d69afa56ebefc045591259d67de2b89eddba0c97d95586',
  },
  contests: [],
  cases,
};
