import type { RulesFixture } from '../../../types.ts';
import { SOURCE_2024, WCCCD_TRUSTEE, cases } from './offices.ts';

// The August to November 2024 Election Dates: the Wayne County Community College trustees'
// petitions of 23 April (the fifteenth Tuesday before the August 6 primary) and the write-in
// declarations of 26 July (the second Friday before it).
const QUOTE_PETITIONS =
  'Tuesday, April 23, 2024 4:00 p.m. Deadline for candidates seeking a Wayne County Community College Trustee position to file an Affidavit of Identity and a nonpartisan nominating petition. Withdrawal deadline elapses at 4:00 p.m. on April 26.';
const QUOTE_WRITE_IN =
  "Friday, July 26, 2024 4:00 p.m. Write-in candidates' declaration of intent form due to respective filing official.";
const PRIMARY = { date: '2024-08-06', kind: 'primary', party: null } as const;
const WCCCD = [['wcccd', WCCCD_TRUSTEE]] as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2024,
  contests: [],
  cases: [
    ...cases(
      2024,
      PRIMARY,
      WCCCD,
      'nonpartisan',
      {
        track: 'nonpartisan',
        closesOn: '2024-04-23',
        closesTime: '16:00',
        withdrawalDeadline: '2024-04-26',
      },
      QUOTE_PETITIONS,
    ),
    ...cases(
      2024,
      PRIMARY,
      WCCCD,
      'primary-write-in',
      { track: 'write_in', closesOn: '2024-07-26', closesTime: '16:00' },
      QUOTE_WRITE_IN,
    ),
  ],
};
