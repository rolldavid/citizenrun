import type { RulesFixture } from '../../../types.ts';
import { PRESIDENTIAL_YEAR, SOURCE_2024, cases, contestsOf, cycle } from './offices.ts';

// The State Election Board's 2024 Candidate Filing Archives page: the statewide filing period of
// 3 to 5 April (the first Wednesday of April and the Friday after it) and the year's three elections.
const QUOTE_DATES =
  'Primary Election: Tuesday, June 18, 2024 Runoff Primary Election: Tuesday, August 27, 2024 General Election: Tuesday, November 5, 2024';
const QUOTE_FILING = '2024 Statewide Candidate Filing April 3 - 5, 2024 (8 a.m. - 5 p.m.)';

export const fixture: RulesFixture = {
  state: 'OK',
  source: SOURCE_2024,
  contests: contestsOf(
    2024,
    PRESIDENTIAL_YEAR,
    cycle('2024-06-18', '2024-08-27', '2024-11-05'),
    QUOTE_DATES,
  ),
  cases: cases(
    2024,
    { date: '2024-06-18', kind: 'primary', party: 'democratic' },
    PRESIDENTIAL_YEAR,
    'declaration',
    { track: 'party_primary', opensOn: '2024-04-03', closesOn: '2024-04-05', closesTime: '17:00' },
    QUOTE_FILING,
  ),
};
