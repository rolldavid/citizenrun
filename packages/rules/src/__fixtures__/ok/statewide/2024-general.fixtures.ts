import type { RulesFixture } from '../../../types.ts';
import { PRESIDENTIAL_YEAR, SOURCE_2024, cases } from './offices.ts';

// The State Election Board's 2024 Candidate Filing Archives page: every candidate, an independent
// as well as a party's, files in the statewide period of 3 to 5 April.
const QUOTE_FILING = '2024 Statewide Candidate Filing April 3 - 5, 2024 (8 a.m. - 5 p.m.)';

export const fixture: RulesFixture = {
  state: 'OK',
  source: SOURCE_2024,
  contests: [],
  cases: cases(
    2024,
    { date: '2024-11-05', kind: 'general', party: null },
    PRESIDENTIAL_YEAR,
    'independent',
    {
      track: 'independent',
      opensOn: '2024-04-03',
      closesOn: '2024-04-05',
      closesTime: '17:00',
      petitionDue: null,
    },
    QUOTE_FILING,
  ),
};
