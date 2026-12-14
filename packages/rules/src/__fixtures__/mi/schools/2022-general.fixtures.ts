import type { RulesFixture } from '../../../types.ts';
import {
  LOCAL_BOARDS,
  SOURCE_2022,
  STATEWIDE_BOARDS,
  WCCCD_TRUSTEE,
  cases,
  contestsOf,
} from './offices.ts';

// The Bureau of Elections' 2022 Michigan Election Dates: the November 8 general, the school board
// and community college petitions of 26 July (the fifteenth Tuesday before it), the qualifying
// petitions of 21 July (the 110th day before it; the third day after is Sunday 24 July, so the
// withdrawal moves to Monday 25 July) and the write-in declarations of 28 October.
const QUOTE_DATES = 'August 2, 2022 Primary and November 8, 2022 General Election';
const QUOTE_BOARDS =
  'State Board of Education (2 seats) University of Michigan Regents (2 seats) Michigan State University Trustees (2 seats) Wayne State University Governors (2 seats)';
const QUOTE_SCHOOL =
  'By 4:00 p.m., July 26, 2022 Candidates for Local School Board and Community College Trustee file an Affidavit of Identity and a nonpartisan nominating petition. (A $100.00 nonrefundable fee may be filed in lieu of a petition.) Withdrawal deadline elapses at 4:00 p.m. on July 29.';
const QUOTE_QUALIFYING =
  'By 4:00 p.m., July 21, 2022 Candidates without political party affiliation seeking partisan offices file qualifying petitions and Affidavit of Identity for the November general election. Withdrawal deadline elapses at 4:00 p.m. on July 25.';
const QUOTE_WRITE_IN =
  'By 4:00 p.m., Oct. 28, 2022 Write-in candidates file Declaration of Intent forms for the November general election.';
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const WRITE_IN = { track: 'write_in', closesOn: '2022-10-28', closesTime: '16:00' } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2022,
  contests: [
    ...contestsOf(2022, LOCAL_BOARDS, [GENERAL], QUOTE_DATES),
    ...contestsOf(2022, STATEWIDE_BOARDS, [GENERAL], QUOTE_BOARDS),
  ],
  cases: [
    ...cases(
      2022,
      GENERAL,
      LOCAL_BOARDS,
      'nonpartisan',
      {
        track: 'nonpartisan',
        closesOn: '2022-07-26',
        closesTime: '16:00',
        withdrawalDeadline: '2022-07-29',
      },
      QUOTE_SCHOOL,
    ),
    ...cases(2022, GENERAL, LOCAL_BOARDS, 'general-write-in', WRITE_IN, QUOTE_WRITE_IN),
    ...cases(
      2022,
      GENERAL,
      STATEWIDE_BOARDS,
      'independent',
      {
        track: 'independent',
        closesOn: '2022-07-21',
        closesTime: '16:00',
        withdrawalDeadline: '2022-07-25',
      },
      QUOTE_QUALIFYING,
    ),
    ...cases(2022, GENERAL, STATEWIDE_BOARDS, 'general-write-in', WRITE_IN, QUOTE_WRITE_IN),
    ...cases(
      2022,
      GENERAL,
      [['wcccd', WCCCD_TRUSTEE]],
      'general-write-in',
      WRITE_IN,
      QUOTE_WRITE_IN,
    ),
  ],
};
