import type { RulesFixture } from '../../../types.ts';
import { GUBERNATORIAL_YEAR, SOURCE_2022, cases, contestsOf, cycle } from './offices.ts';

// The State Election Board's 2022 filing packet: the filing period of 13 to 15 April (the second
// Wednesday of April and the Friday after it, before Laws 2023, c. 329), the year's three elections
// and the last day to withdraw from the Primary Election.
const QUOTE_DATES =
  'Primary Election … Election Day Tuesday, June 28 7 A.M. – 7 P.M. … Runoff Primary Election … Election Day Tuesday, August 23 7 A.M. – 7 P.M. … General Election … Election Day Tuesday, November 8 7 A.M. – 7 P.M.';
const QUOTE_FILING =
  'Candidate Filing Period Wednesday, April 13, 8 A.M. – 5 P.M. Thursday, April 14, 8 A.M. – 5 P.M. Friday, April 15, 8 A.M. – 5 P.M. … A candidate may withdraw from the Primary Election by filing a written notice with the Secretary of the State Election Board before 5 p.m. on the second business day following the close of the filing period – Tuesday, April 19, 2022.';

export const fixture: RulesFixture = {
  state: 'OK',
  source: SOURCE_2022,
  contests: contestsOf(
    2022,
    GUBERNATORIAL_YEAR,
    cycle('2022-06-28', '2022-08-23', '2022-11-08'),
    QUOTE_DATES,
  ),
  cases: cases(
    2022,
    { date: '2022-06-28', kind: 'primary', party: 'republican' },
    GUBERNATORIAL_YEAR,
    'declaration',
    {
      track: 'party_primary',
      opensOn: '2022-04-13',
      closesOn: '2022-04-15',
      closesTime: '17:00',
      withdrawalDeadline: '2022-04-19',
    },
    QUOTE_FILING,
  ),
};
