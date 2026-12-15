// The Division of Elections' 2022-2023 calendar: the August 23 primary and November 8 general
// election of 2022, at which Miami-Dade's even residence areas and a board elected in parts are up.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022, boardYear } from './calendars.ts';
import { MIAMI_DADE_DISTRICT_1, MIAMI_DADE_DISTRICT_2, ORANGE_BOARD } from './offices.ts';

const DATES =
  'August 23 (Tue) ELECTION DAY - PRIMARY ELECTION §100.061, F.S. – On the Tuesday 11 weeks … November 8 (Tue) ELECTION DAY - GENERAL ELECTION';
const YEAR = boardYear('2022-08-23', '2022-11-08');

export const fixture: RulesFixture = {
  state: 'FL',
  source: CALENDAR_2022,
  contests: [
    {
      id: 'fl-2022-miami-dade-school-board-district-2-contests',
      office: MIAMI_DADE_DISTRICT_2,
      year: 2022,
      expect: YEAR,
      quote: DATES,
    },
    {
      id: 'fl-2022-miami-dade-school-board-district-1-contests',
      office: MIAMI_DADE_DISTRICT_1,
      year: 2022,
      expect: [],
      quote: DATES,
    },
    {
      id: 'fl-2022-orange-school-board-contests',
      office: ORANGE_BOARD,
      year: 2022,
      expect: YEAR,
      quote: DATES,
    },
  ],
  cases: [],
};
