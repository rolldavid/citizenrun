import type { RulesFixture } from '../../../types.ts';
import {
  LOCAL_BOARDS,
  SOURCE_2026,
  STATEWIDE_BOARDS,
  WCCCD_TRUSTEE,
  cases,
  contestsOf,
} from './offices.ts';

// The Wayne County Clerk's August to November 2026 Election Dates: the November 3 general, the
// school board and community college petitions of 21 July (the fifteenth Tuesday before it), the
// qualifying petitions of 16 July (the 110th day before it; the third day after is Sunday 19 July,
// so the withdrawal moves to Monday 20 July) and the write-in declarations of 23 October. The school
// board row runs across a page break of the calendar.
const QUOTE_DATES = 'August 4, 2026 – Primary November 3, 2026 – General Election';
const QUOTE_SCHOOL =
  'Tuesday, July 21, 2026 4 p.m. Deadline for candidates for local school board and community college trustee to file an Affidavit of Identity and a nonpartisan nominating petition. (A $100.00 nonrefundable fee may be filed in lieu of a petition.) Withdrawal deadline elapses at 4 p.m. on July 24.';
const QUOTE_QUALIFYING =
  'Thursday, July 16, 2026 4 p.m. Deadline for candidates without political party affiliation seeking partisan offices to file qualifying petitions and Affidavit of Identity for the November General Election. Withdrawal deadline elapses at 4 p.m. on July 20.';
const QUOTE_WRITE_IN =
  "Friday, October 23, 2026 4 p.m. Write-in candidates' Declaration of Intent form due to respective filing official.";
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const WRITE_IN = { track: 'write_in', closesOn: '2026-10-23', closesTime: '16:00' } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2026,
  contests: [
    ...contestsOf(2026, LOCAL_BOARDS, [GENERAL], QUOTE_DATES),
    ...contestsOf(2026, STATEWIDE_BOARDS, [GENERAL], QUOTE_DATES),
  ],
  cases: [
    ...cases(
      2026,
      GENERAL,
      LOCAL_BOARDS,
      'nonpartisan',
      {
        track: 'nonpartisan',
        closesOn: '2026-07-21',
        closesTime: '16:00',
        withdrawalDeadline: '2026-07-24',
      },
      QUOTE_SCHOOL,
    ),
    ...cases(2026, GENERAL, LOCAL_BOARDS, 'general-write-in', WRITE_IN, QUOTE_WRITE_IN),
    ...cases(
      2026,
      GENERAL,
      STATEWIDE_BOARDS,
      'independent',
      {
        track: 'independent',
        closesOn: '2026-07-16',
        closesTime: '16:00',
        withdrawalDeadline: '2026-07-20',
      },
      QUOTE_QUALIFYING,
    ),
    ...cases(2026, GENERAL, STATEWIDE_BOARDS, 'general-write-in', WRITE_IN, QUOTE_WRITE_IN),
    ...cases(
      2026,
      GENERAL,
      [['wcccd', WCCCD_TRUSTEE]],
      'general-write-in',
      WRITE_IN,
      QUOTE_WRITE_IN,
    ),
  ],
};
