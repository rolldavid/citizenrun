import type { RulesFixture } from '../../../types.ts';
import {
  SOURCE_2022_GUIDE,
  YEAR_2022,
  YEAR_2022_JUNE_FIRST,
  cases,
  contestsOf,
  cycle,
} from './offices.ts';

// The Secretary of State's "How to Become a Candidate" (2022): the partisan deadline of 1 June for
// the offices not redistricted, the independent deadline of 1 August, the primary on 2 August and
// the general on 8 November.
const QUOTE_DATES =
  'KEY 2022 CANDIDATE ELECTION DATES WEDNESDAY, JUNE 1 (12:00 p.m.) | Partisan candidate filing deadline MONDAY, AUGUST 1 (12:00 p.m.) | Independent candidate filing deadline TUESDAY, AUGUST 2 | Primary Election TUESDAY, NOVEMBER 8 | General Election';

export const fixture: RulesFixture = {
  state: 'KS',
  source: SOURCE_2022_GUIDE,
  contests: contestsOf(2022, YEAR_2022, cycle('2022-08-02', '2022-11-08'), QUOTE_DATES),
  cases: [
    ...cases(
      2022,
      { date: '2022-08-02', kind: 'primary', party: 'republican' },
      YEAR_2022_JUNE_FIRST,
      'declaration',
      { track: 'party_primary', closesOn: '2022-06-01', closesTime: '12:00' },
      'WEDNESDAY, JUNE 1 (12:00 p.m.) | Partisan candidate filing deadline',
    ),
    ...cases(
      2022,
      { date: '2022-11-08', kind: 'general', party: null },
      YEAR_2022,
      'independent',
      { track: 'independent', closesOn: '2022-08-01', closesTime: '12:00' },
      'MONDAY, AUGUST 1 (12:00 p.m.) | Independent candidate filing deadline',
    ),
  ],
};
