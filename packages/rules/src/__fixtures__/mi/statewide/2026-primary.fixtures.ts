import type { RulesFixture } from '../../../types.ts';
import {
  CONVENTION_OFFICES,
  GUBERNATORIAL_2026,
  SOURCE_2026,
  cases,
  contestsOf,
  cycle,
} from './offices.ts';

// The Wayne County Clerk's August to November 2026 Election Dates: the August 4 primary, the
// petitions (or the $100 fee) of 21 April (the fifteenth Tuesday before it) and the write-in
// declarations of 24 July (the second Friday before).
const QUOTE_DATES = 'August 4, 2026 – Primary November 3, 2026 – General Election';
const QUOTE_PETITIONS =
  'Tuesday, April 21, 2026 4 p.m. Nominating petitions (or $100 if applicable) and Affidavits of Identity for partisan and nonpartisan candidates due. Withdrawal deadline elapses at 4 p.m. on April 24.';
const QUOTE_WRITE_IN =
  "Friday, July 24, 2026 4 p.m. Write-in candidates' Declaration of Intent form for August Primary due to respective filing official.";
const PRIMARY = { date: '2026-08-04', kind: 'primary', party: 'democratic' } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2026,
  contests: [
    ...contestsOf(2026, GUBERNATORIAL_2026, cycle('2026-08-04', '2026-11-03'), QUOTE_DATES),
    ...contestsOf(
      2026,
      CONVENTION_OFFICES,
      [{ date: '2026-11-03', kind: 'general', party: null }],
      QUOTE_DATES,
    ),
  ],
  cases: [
    ...cases(
      2026,
      PRIMARY,
      GUBERNATORIAL_2026,
      'party-primary',
      {
        track: 'party_primary',
        closesOn: '2026-04-21',
        closesTime: '16:00',
        withdrawalDeadline: '2026-04-24',
      },
      QUOTE_PETITIONS,
    ),
    ...cases(
      2026,
      PRIMARY,
      GUBERNATORIAL_2026,
      'primary-write-in',
      { track: 'write_in', closesOn: '2026-07-24', closesTime: '16:00' },
      QUOTE_WRITE_IN,
    ),
  ],
};
