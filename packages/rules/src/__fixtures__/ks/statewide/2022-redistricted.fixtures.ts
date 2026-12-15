import type { RulesFixture } from '../../../types.ts';
import { SOURCE_2022_REDISTRICTED, YEAR_2022_JUNE_TENTH, cases } from './offices.ts';

// The Secretary of State's reminder of 7 June 2022: the offices whose districts were drawn after
// 10 May file by noon on Friday, 10 June 2022 (K.S.A. 25-205(h)(2)).
const QUOTE =
  'Today, Secretary of State Scott Schwab reminded candidates who are running for the United States House of Representatives, Kansas House of Representatives, or State Board of Education to file by 12:00 p.m. (noon) on Friday, June 10, 2022.';

export const fixture: RulesFixture = {
  state: 'KS',
  source: SOURCE_2022_REDISTRICTED,
  contests: [],
  cases: cases(
    2022,
    { date: '2022-08-02', kind: 'primary', party: 'democratic' },
    YEAR_2022_JUNE_TENTH,
    'redistricted-declaration',
    { track: 'party_primary', closesOn: '2022-06-10', closesTime: '12:00' },
    QUOTE,
  ),
};
