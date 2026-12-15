import type { RulesFixture } from '../../../types.ts';
import {
  CONVENTION_OFFICES,
  GUBERNATORIAL_2022,
  SOURCE_2022,
  cases,
  contestsOf,
  cycle,
} from './offices.ts';

// The Bureau of Elections' 2022 booklet: the August 2 primary, the petitions of 19 April (the
// fifteenth Tuesday before it) and the write-in declarations of 22 July (the second Friday before).
const QUOTE_DATES = 'August 2, 2022 Primary and November 8, 2022 General Election';
const QUOTE_PETITIONS =
  'By 4:00 p.m., April 19, 2022 Candidates for partisan and nonpartisan offices (other than judicial candidates) file nominating petitions (or fees if applicable) and Affidavit of Identity for the August primary. Withdrawal deadline elapses at 4:00 p.m. on April 22.';
const QUOTE_WRITE_IN =
  'By 4:00 p.m., July 22, 2022 Write-in candidates other than write-in candidates who seek precinct delegate positions file Declaration of Intent forms for the August primary.';
const PRIMARY = { date: '2022-08-02', kind: 'primary', party: 'democratic' } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2022,
  contests: [
    ...contestsOf(2022, GUBERNATORIAL_2022, cycle('2022-08-02', '2022-11-08'), QUOTE_DATES),
    ...contestsOf(
      2022,
      CONVENTION_OFFICES,
      [{ date: '2022-11-08', kind: 'general', party: null }],
      QUOTE_DATES,
    ),
  ],
  cases: [
    ...cases(
      2022,
      PRIMARY,
      GUBERNATORIAL_2022,
      'party-primary',
      {
        track: 'party_primary',
        closesOn: '2022-04-19',
        closesTime: '16:00',
        withdrawalDeadline: '2022-04-22',
      },
      QUOTE_PETITIONS,
    ),
    ...cases(
      2022,
      PRIMARY,
      GUBERNATORIAL_2022,
      'primary-write-in',
      { track: 'write_in', closesOn: '2022-07-22', closesTime: '16:00' },
      QUOTE_WRITE_IN,
    ),
  ],
};
