import type { RulesFixture } from '../../../types.ts';
import { GUBERNATORIAL_YEAR, SOURCE_2022, cases } from './offices.ts';

// The State Election Board's 2022 filing packet: an independent candidate files in the same April
// period as a party's, and may withdraw from the General Election until the Friday after the
// Runoff Primary Election.
const QUOTE_INDEPENDENT =
  'Candidate Filing Period Wednesday, April 13, 8 A.M. – 5 P.M. Thursday, April 14, 8 A.M. – 5 P.M. Friday, April 15, 8 A.M. – 5 P.M. … A candidate may withdraw from the General Election by filing a written notice before 5 p.m. on the Friday following the Runoff Primary Election – August 26, 2022.';

export const fixture: RulesFixture = {
  state: 'OK',
  source: SOURCE_2022,
  contests: [],
  cases: cases(
    2022,
    { date: '2022-11-08', kind: 'general', party: null },
    GUBERNATORIAL_YEAR,
    'independent',
    {
      track: 'independent',
      opensOn: '2022-04-13',
      closesOn: '2022-04-15',
      closesTime: '17:00',
      petitionDue: null,
      withdrawalDeadline: '2022-08-26',
    },
    QUOTE_INDEPENDENT,
  ),
};
