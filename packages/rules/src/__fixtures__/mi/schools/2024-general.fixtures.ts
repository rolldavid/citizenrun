import type { RulesFixture } from '../../../types.ts';
import {
  LOCAL_BOARDS,
  SOURCE_2024,
  STATEWIDE_BOARDS,
  WCCCD_TRUSTEE,
  cases,
  contestsOf,
} from './offices.ts';

// The August to November 2024 Election Dates: the November 5 general, the school board and
// community college petitions of 23 July (the fifteenth Tuesday before it), the qualifying
// petitions of 18 July (the 110th day before it; the third day after is Sunday 21 July, so the
// withdrawal moves to Monday 22 July) and the write-in declarations of 25 October.
const QUOTE_DATES = 'August 6, 2024 Primary November 5, 2024 General';
const QUOTE_SCHOOL =
  'Tuesday, July 23, 2024 4:00 p.m. Deadline for candidates for Local School Board and Community College Trustee to file an Affidavit of Identity and a nonpartisan nominating petition. (A $100.00 nonrefundable fee may be filed in lieu of a petition.) Withdrawal deadline elapses at 4:00 p.m. on July 26.';
const QUOTE_QUALIFYING =
  'Thursday, July 18, 2024 4:00 p.m. Deadline for candidates without political party affiliation seeking partisan offices to file qualifying petitions and Affidavit of Identity for the November general election. Withdrawal deadline elapses at 4:00 p.m. on July 22.';
const QUOTE_WRITE_IN =
  "Friday, October 25, 2024 4:00 p.m. Write-in candidates' declaration of intent form due to respective filing official.";
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
const WRITE_IN = { track: 'write_in', closesOn: '2024-10-25', closesTime: '16:00' } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2024,
  contests: [
    ...contestsOf(2024, LOCAL_BOARDS, [GENERAL], QUOTE_DATES),
    ...contestsOf(2024, STATEWIDE_BOARDS, [GENERAL], QUOTE_DATES),
  ],
  cases: [
    ...cases(
      2024,
      GENERAL,
      LOCAL_BOARDS,
      'nonpartisan',
      {
        track: 'nonpartisan',
        closesOn: '2024-07-23',
        closesTime: '16:00',
        withdrawalDeadline: '2024-07-26',
      },
      QUOTE_SCHOOL,
    ),
    ...cases(2024, GENERAL, LOCAL_BOARDS, 'general-write-in', WRITE_IN, QUOTE_WRITE_IN),
    ...cases(
      2024,
      GENERAL,
      STATEWIDE_BOARDS,
      'independent',
      {
        track: 'independent',
        closesOn: '2024-07-18',
        closesTime: '16:00',
        withdrawalDeadline: '2024-07-22',
      },
      QUOTE_QUALIFYING,
    ),
    ...cases(2024, GENERAL, STATEWIDE_BOARDS, 'general-write-in', WRITE_IN, QUOTE_WRITE_IN),
    ...cases(
      2024,
      GENERAL,
      [['wcccd', WCCCD_TRUSTEE]],
      'general-write-in',
      WRITE_IN,
      QUOTE_WRITE_IN,
    ),
  ],
};
