import type { RulesFixture } from '../../../types.ts';
import { SOURCE_2024, STATE_HOUSE, STATE_SENATE_EVEN, US_HOUSE, noticeCases } from './offices.ts';

// June 1, 2024 was a Saturday: the notice gives Monday, June 3 (Wis. Stat. 990.001 (4) (c)).
const QUOTE =
  'NOTICE IS FURTHER GIVEN that a primary election will be held in the towns, villages, cities, wards, and election districts of the State of Wisconsin on Tuesday, August 13, 2024, and an election will be held on Tuesday, November 5, 2024. … The first day to circulate nomination papers is April 15, 2024, and the final day for filing nomination papers is 5:00 p.m. on Monday, June 3, 2024.';

export const fixture: RulesFixture = {
  state: 'WI',
  source: SOURCE_2024,
  contests: [],
  cases: noticeCases(
    {
      year: 2024,
      primary: '2024-08-13',
      general: '2024-11-05',
      circulate: '2024-04-15',
      file: '2024-06-03',
      quote: QUOTE,
    },
    [
      ['stateSenateEven', STATE_SENATE_EVEN],
      ['stateHouse', STATE_HOUSE],
      ['usHouse', US_HOUSE],
    ],
  ),
};
