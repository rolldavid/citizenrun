// The county contests of the August 10, 2024 primary and the November 5, 2024 general, as the
// Office of Elections' 2024 proclamation publishes them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import {
  HAWAII_COUNCIL,
  HAWAII_MAYOR,
  HAWAII_PROSECUTOR,
  HONOLULU_PROSECUTOR,
  KAUAI_COUNCIL,
  KAUAI_PROSECUTOR,
  MAUI_COUNCIL_EAST_MAUI,
} from './offices.ts';
import { PROCLAMATION_2024, countyContests } from './sources.ts';

const DAYS =
  'a Primary Election will be held on Saturday, August 10, 2024, and that a General Election will be held on Tuesday, November 5, 2024, throughout the State of Hawaii for the purpose of nominating and/or electing:';
const ELECTED = countyContests('2024-08-10', '2024-11-05');
const HAWAII = `${DAYS} … One Mayor, one Prosecuting Attorney, and nine Councilmembers for the County of Hawaii;`;
const KAUAI = `${DAYS} … One Prosecuting Attorney and seven Councilmembers for the County of Kauai; and`;

export const fixture: RulesFixture = {
  state: 'HI',
  source: PROCLAMATION_2024,
  contests: [
    {
      id: 'hi-2024-honolulu-prosecuting-attorney-contests',
      office: HONOLULU_PROSECUTOR,
      year: 2024,
      expect: ELECTED,
      quote: `${DAYS} … One Mayor, one Prosecuting Attorney, and five Councilmembers for the City and County of Honolulu.`,
    },
    {
      id: 'hi-2024-hawaii-county-mayor-contests',
      office: HAWAII_MAYOR,
      year: 2024,
      expect: ELECTED,
      quote: HAWAII,
    },
    {
      id: 'hi-2024-hawaii-county-prosecuting-attorney-contests',
      office: HAWAII_PROSECUTOR,
      year: 2024,
      expect: ELECTED,
      quote: HAWAII,
    },
    {
      id: 'hi-2024-hawaii-county-council-contests',
      office: HAWAII_COUNCIL,
      year: 2024,
      expect: ELECTED,
      quote: HAWAII,
    },
    {
      id: 'hi-2024-maui-county-council-contests',
      office: MAUI_COUNCIL_EAST_MAUI,
      year: 2024,
      expect: ELECTED,
      quote: `${DAYS} … Nine Councilmembers for the County of Maui;`,
    },
    {
      id: 'hi-2024-kauai-county-prosecuting-attorney-contests',
      office: KAUAI_PROSECUTOR,
      year: 2024,
      expect: ELECTED,
      quote: KAUAI,
    },
    {
      id: 'hi-2024-kauai-county-council-contests',
      office: KAUAI_COUNCIL,
      year: 2024,
      expect: ELECTED,
      quote: KAUAI,
    },
  ],
  cases: [],
};
