// The county contests of the August 13, 2022 primary and the November 8, 2022 general, as the
// Office of Elections' 2022 proclamation publishes them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { HAWAII_COUNCIL, KAUAI_COUNCIL, KAUAI_MAYOR, MAUI_COUNCIL_EAST_MAUI, MAUI_MAYOR } from './offices.ts';
import { PROCLAMATION_2022, countyContests } from './sources.ts';

const DAYS =
  'a Primary Election will be held on Saturday, August 13, 2022, and that a General Election will be held on Tuesday, November 8, 2022, throughout the State of Hawaii for the purpose of nominating and/or electing:';
const ELECTED = countyContests('2022-08-13', '2022-11-08');

export const fixture: RulesFixture = {
  state: 'HI',
  source: PROCLAMATION_2022,
  contests: [
    {
      id: 'hi-2022-hawaii-county-council-contests',
      office: HAWAII_COUNCIL,
      year: 2022,
      expect: ELECTED,
      quote: `${DAYS} … Nine Councilmembers for the County of Hawaii;`,
    },
    {
      id: 'hi-2022-maui-county-mayor-contests',
      office: MAUI_MAYOR,
      year: 2022,
      expect: ELECTED,
      quote: `${DAYS} … One Mayor and nine Councilmembers for the County of Maui;`,
    },
    {
      id: 'hi-2022-maui-county-council-contests',
      office: MAUI_COUNCIL_EAST_MAUI,
      year: 2022,
      expect: ELECTED,
      quote: `${DAYS} … One Mayor and nine Councilmembers for the County of Maui;`,
    },
    {
      id: 'hi-2022-kauai-county-mayor-contests',
      office: KAUAI_MAYOR,
      year: 2022,
      expect: ELECTED,
      quote: `${DAYS} … One Mayor and seven Councilmembers for the County of Kauai; and`,
    },
    {
      id: 'hi-2022-kauai-county-council-contests',
      office: KAUAI_COUNCIL,
      year: 2022,
      expect: ELECTED,
      quote: `${DAYS} … One Mayor and seven Councilmembers for the County of Kauai; and`,
    },
  ],
  cases: [],
};
