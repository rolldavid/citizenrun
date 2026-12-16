import type { RulesFixture } from '../../../types.ts';
import { SOURCE_2026, WCCCD_TRUSTEE, cases } from './offices.ts';

// The Wayne County Clerk's August to November 2026 Election Dates: the Wayne County Community
// College trustees' petitions of 21 April (the fifteenth Tuesday before the August 4 primary) and
// the write-in declarations of 24 July (the second Friday before it).
const QUOTE_PETITIONS =
  'Tuesday, April 21, 2026 4 p.m. Deadline for candidates seeking a Wayne County Community College Trustee position to file an Affidavit of Identity and a nonpartisan nominating petition. Withdrawal deadline elapses at 4 p.m. on April 24.';
const QUOTE_WRITE_IN =
  "Friday, July 24, 2026 4 p.m. Write-in candidates' Declaration of Intent form for August Primary due to respective filing official.";
const PRIMARY = { date: '2026-08-04', kind: 'primary', party: null } as const;
const WCCCD = [['wcccd', WCCCD_TRUSTEE]] as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2026,
  contests: [],
  cases: [
    ...cases(
      2026,
      PRIMARY,
      WCCCD,
      'nonpartisan',
      {
        track: 'nonpartisan',
        closesOn: '2026-04-21',
        closesTime: '16:00',
        withdrawalDeadline: '2026-04-24',
      },
      QUOTE_PETITIONS,
    ),
    ...cases(
      2026,
      PRIMARY,
      WCCCD,
      'primary-write-in',
      { track: 'write_in', closesOn: '2026-07-24', closesTime: '16:00' },
      QUOTE_WRITE_IN,
    ),
  ],
};
