import type { RulesFixture } from '../../../types.ts';
import { CONVENTION_FILERS, GUBERNATORIAL_2026, SOURCE_2026, cases } from './offices.ts';

// The Wayne County Clerk's August to November 2026 Election Dates: qualifying petitions by 16 July
// (the 110th day before the November 3 general), withdrawal by 20 July (the third day after is
// Sunday 19 July), and write-in declarations by 23 October.
const QUOTE_QUALIFYING =
  'Thursday, July 16, 2026 4 p.m. Deadline for candidates without political party affiliation seeking partisan offices to file qualifying petitions and Affidavit of Identity for the November General Election. Withdrawal deadline elapses at 4 p.m. on July 20.';
const QUOTE_WRITE_IN =
  "Friday, October 23, 2026 4 p.m. Write-in candidates' Declaration of Intent form due to respective filing official.";
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const QUALIFYING = {
  track: 'independent',
  closesOn: '2026-07-16',
  closesTime: '16:00',
  withdrawalDeadline: '2026-07-20',
} as const;
const WRITE_IN = { track: 'write_in', closesOn: '2026-10-23', closesTime: '16:00' } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2026,
  contests: [],
  cases: [
    ...cases(2026, GENERAL, GUBERNATORIAL_2026, 'independent', QUALIFYING, QUOTE_QUALIFYING),
    ...cases(2026, GENERAL, GUBERNATORIAL_2026, 'general-write-in', WRITE_IN, QUOTE_WRITE_IN),
    ...cases(2026, GENERAL, CONVENTION_FILERS, 'independent', QUALIFYING, QUOTE_QUALIFYING),
    ...cases(2026, GENERAL, CONVENTION_FILERS, 'general-write-in', WRITE_IN, QUOTE_WRITE_IN),
  ],
};
