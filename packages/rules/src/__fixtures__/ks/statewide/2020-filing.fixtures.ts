import type { RulesFixture } from '../../../types.ts';
import { SOURCE_2020_FILING, YEAR_2020, cases } from './offices.ts';

// The Secretary of State's reminder of 28 May 2020: partisan candidates file by noon on Monday,
// 1 June 2020 (K.S.A. 25-205), for the primary of 4 August.
const QUOTE =
  'Secretary of State Scott Schwab reminded partisan candidates running for elected office that they must file by 12:00 (noon) on Monday, June 1, 2020.';

export const fixture: RulesFixture = {
  state: 'KS',
  source: SOURCE_2020_FILING,
  contests: [],
  cases: cases(
    2020,
    { date: '2020-08-04', kind: 'primary', party: 'democratic' },
    YEAR_2020,
    'declaration',
    { track: 'party_primary', closesOn: '2020-06-01', closesTime: '12:00' },
    QUOTE,
  ),
};
