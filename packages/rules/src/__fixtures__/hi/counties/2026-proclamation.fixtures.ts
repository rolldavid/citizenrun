// The county contests of the August 8, 2026 primary and the November 3, 2026 general, as the
// Office of Elections' 2026 proclamation publishes them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { HAWAII_COUNCIL, KAUAI_COUNCIL, KAUAI_MAYOR, MAUI_COUNCIL_EAST_MAUI, MAUI_MAYOR } from './offices.ts';
import { PROCLAMATION_2026, countyContests } from './sources.ts';

const DAYS =
  'a Primary Election will be held on Saturday, August 8, 2026, and that a General Election will be held on Tuesday, November 3, 2026, throughout the State of Hawaii for the purpose of nominating and/or electing:';
const ELECTED = countyContests('2026-08-08', '2026-11-03');

export const fixture: RulesFixture = {
  state: 'HI',
  source: PROCLAMATION_2026,
  contests: [
    {
      id: 'hi-2026-hawaii-county-council-contests',
      office: HAWAII_COUNCIL,
      year: 2026,
      expect: ELECTED,
      quote: `${DAYS} … Nine Councilmembers for the County of Hawaii;`,
    },
    {
      id: 'hi-2026-maui-county-mayor-contests',
      office: MAUI_MAYOR,
      year: 2026,
      expect: ELECTED,
      quote: `${DAYS} … One Mayor and nine Councilmembers for the County of Maui;`,
    },
    {
      id: 'hi-2026-maui-county-council-contests',
      office: MAUI_COUNCIL_EAST_MAUI,
      year: 2026,
      expect: ELECTED,
      quote: `${DAYS} … One Mayor and nine Councilmembers for the County of Maui;`,
    },
    {
      id: 'hi-2026-kauai-county-mayor-contests',
      office: KAUAI_MAYOR,
      year: 2026,
      expect: ELECTED,
      quote: `${DAYS} … One Mayor and seven Councilmembers for the County of Kauai; and`,
    },
    {
      id: 'hi-2026-kauai-county-council-contests',
      office: KAUAI_COUNCIL,
      year: 2026,
      expect: ELECTED,
      quote: `${DAYS} … One Mayor and seven Councilmembers for the County of Kauai; and`,
    },
  ],
  cases: [],
};
