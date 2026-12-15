import type { RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  SECRETARY_OF_STATE,
  SOURCE_2026,
  STATE_HOUSE,
  STATE_SENATE_ODD,
  STATE_TREASURER,
  US_HOUSE,
  noticeCases,
} from './offices.ts';

const QUOTE =
  'NOTICE IS HEREBY GIVEN that a primary election will be held in the towns, villages, cities, wards, and election districts of the State of Wisconsin on Tuesday, August 11, 2026, and an election will be held on Tuesday, November 3, 2026. … The first day to circulate nomination papers is April 15, 2026, and the final day for filing nomination papers is 5:00 p.m. on Monday, June 1, 2026.';

export const fixture: RulesFixture = {
  state: 'WI',
  source: SOURCE_2026,
  contests: [],
  cases: noticeCases(
    {
      year: 2026,
      primary: '2026-08-11',
      general: '2026-11-03',
      circulate: '2026-04-15',
      file: '2026-06-01',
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
