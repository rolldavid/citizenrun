// The Grand Haven City Clerk's 2025 information for candidates: nominating petitions for city
// offices elected at the odd year general election by 4 p.m. on Tuesday 22 April 2025 (the
// fifteenth Tuesday before the August 5 primary, MCL 168.644f(1)) and withdrawal by 4 p.m. on
// Friday 25 April. The deadline is the same for every city on that schedule, so the cases are run on
// Detroit's council, elected in 2025.
import type { RulesFixture } from '../../../types.ts';
import { DETROIT_COUNCIL, SOURCE_2025, cases, contestsOf } from './offices.ts';
import type { Named } from './offices.ts';

const QUOTE_DATES = 'August 5, 2025 Primary Election November 4, 2025 General Election';
const QUOTE_PETITIONS =
  'Nominating petitions must be filed with the City Clerk, at 519 Washington by 4:00 p.m. on Tuesday, April 22, 2025.';
const QUOTE_WITHDRAWAL =
  'Candidates wishing to withdraw must submit, in writing, no later than 4:00 p.m. on Friday, April 25, 2025.';
const PRIMARY = { date: '2025-08-05', kind: 'primary', party: null } as const;
const GENERAL = { date: '2025-11-04', kind: 'general', party: null } as const;
const DETROIT: Named = [['detroit-council', DETROIT_COUNCIL]];

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2025,
  contests: contestsOf(2025, DETROIT, [PRIMARY, GENERAL], QUOTE_DATES),
  cases: [
    ...cases(
      2025,
      PRIMARY,
      DETROIT,
      'nonpartisan',
      { track: 'nonpartisan', closesOn: '2025-04-22', closesTime: '16:00' },
      QUOTE_PETITIONS,
    ),
    ...cases(
      2025,
      PRIMARY,
      DETROIT,
      'nonpartisan-withdrawal',
      { track: 'nonpartisan', withdrawalDeadline: '2025-04-25' },
      QUOTE_WITHDRAWAL,
    ),
  ],
};
