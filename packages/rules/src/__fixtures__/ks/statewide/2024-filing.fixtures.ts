import type { RulesFixture } from '../../../types.ts';
import { SOURCE_2024_FILING, YEAR_2024, cases } from './offices.ts';

// The Secretary of State's reminder of 30 May 2024: 1 June 2024 was a Saturday, so the deadline
// moved to noon on Monday, 3 June (K.S.A. 25-205(a)(1)). The primary of 6 August is the date of the
// release of 29 August 2024 (2024-canvass).
const QUOTE =
  'TOPEKA – Today, Secretary of State Scott Schwab reminded candidates who are running for national, state, county, township, and precinct offices to file by 12:00 p.m. on Monday, June 3.';

export const fixture: RulesFixture = {
  state: 'KS',
  source: SOURCE_2024_FILING,
  contests: [],
  cases: cases(
    2024,
    { date: '2024-08-06', kind: 'primary', party: 'republican' },
    YEAR_2024,
    'declaration',
    { track: 'party_primary', closesOn: '2024-06-03', closesTime: '12:00' },
    QUOTE,
  ),
};
