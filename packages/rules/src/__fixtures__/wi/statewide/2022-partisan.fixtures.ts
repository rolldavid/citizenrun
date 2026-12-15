import type { RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  SECRETARY_OF_STATE,
  SOURCE_2022,
  STATE_HOUSE,
  STATE_SENATE_ODD,
  STATE_TREASURER,
  US_HOUSE,
  noticeCases,
} from './offices.ts';

const QUOTE =
  'A primary election will be held in the towns, villages, cities, wards, and election districts of the State of Wisconsin on Tuesday, August 9, 2022, and an election will be held on Tuesday, November 8, 2022. … The first day to circulate nomination papers is April 15, 2022, and the final day for filing nomination papers is 5:00 p.m. on Wednesday, June 1, 2022.';

export const fixture: RulesFixture = {
  state: 'WI',
  source: SOURCE_2022,
  contests: [],
  cases: noticeCases(
    {
      year: 2022,
      primary: '2022-08-09',
      general: '2022-11-08',
      circulate: '2022-04-15',
      file: '2022-06-01',
      quote: QUOTE,
    },
    [
      ['governor', GOVERNOR],
      ['lieutenantGovernor', LIEUTENANT_GOVERNOR],
      ['attorneyGeneral', ATTORNEY_GENERAL],
      ['secretaryOfState', SECRETARY_OF_STATE],
      ['stateTreasurer', STATE_TREASURER],
      ['stateSenateOdd', STATE_SENATE_ODD],
      ['stateHouse', STATE_HOUSE],
      ['usHouse', US_HOUSE],
    ],
  ),
};
