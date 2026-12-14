import type { RulesFixture } from '../../../types.ts';
import { SOURCE_2022, WCCCD_TRUSTEE, cases } from './offices.ts';

// The Bureau of Elections' 2022 Michigan Election Dates: the Wayne County Community College
// trustees' petitions of 19 April (the fifteenth Tuesday before the August 2 primary) and the
// write-in declarations of 22 July (the second Friday before it).
const QUOTE_PETITIONS =
  'By 4:00 p.m., April 19, 2022 Candidates seeking a Wayne County Community College Trustee position file an Affidavit of Identity and a nonpartisan nominating petition. Withdrawal deadline elapses at 4:00 p.m. on April 22.';
const QUOTE_WRITE_IN =
  'By 4:00 p.m., July 22, 2022 Write-in candidates other than write-in candidates who seek precinct delegate positions file Declaration of Intent forms for the August primary.';
const PRIMARY = { date: '2022-08-02', kind: 'primary', party: null } as const;
const WCCCD = [['wcccd', WCCCD_TRUSTEE]] as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2022,
  contests: [],
  cases: [
    ...cases(
      2022,
      PRIMARY,
      WCCCD,
      'nonpartisan',
      {
        track: 'nonpartisan',
        closesOn: '2022-04-19',
        closesTime: '16:00',
        withdrawalDeadline: '2022-04-22',
      },
      QUOTE_PETITIONS,
    ),
    ...cases(
      2022,
      PRIMARY,
      WCCCD,
      'primary-write-in',
      { track: 'write_in', closesOn: '2022-07-22', closesTime: '16:00' },
      QUOTE_WRITE_IN,
    ),
  ],
};
