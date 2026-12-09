// The general municipal election of April 2, 2024: district filing opened December 5, 2023 and closed
// December 26, 2023 (the calendar's "First Day for Candidate Filing" and "Last Day for Candidate Filing").
import type { RulesFixture } from '../../../types.ts';
import {
  AMBULANCE_DIRECTORS,
  HOSPITAL_DIRECTORS,
  ROAD_COMMISSIONERS,
  WATER_SUPPLY_DIRECTORS,
} from './offices.ts';

/** The calendar's row: election day, style, last day to register, first and last day to file, certification. */
export const APRIL_2024 =
  'April 2, 2024 General Municipal Election Day March 6, 2024 December 5, 2023 December 26, 2023 January 23, 2024';

const CONTEST = { date: '2024-04-02', kind: 'general', party: null } as const;
const WINDOW = { track: 'nonpartisan', opensOn: '2023-12-05', closesOn: '2023-12-26' } as const;

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State: 2024 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2024cal',
    retrievedOn: '2026-12-07',
    sha256: 'fe7bc31892b638c62bb7ff9359938d934f4a7ddc714325721d748589145f590d',
  },
  contests: [
    {
      id: 'mo-2024-contests-waterSupplyDirectors',
      office: WATER_SUPPLY_DIRECTORS,
      year: 2024,
      expect: [CONTEST],
      quote: APRIL_2024,
    },
    {
      id: 'mo-2024-contests-roadCommissioners',
      office: ROAD_COMMISSIONERS,
      year: 2024,
      expect: [CONTEST],
      quote: APRIL_2024,
    },
  ],
  cases: [
    {
      id: 'mo-2024-april-waterSupplyDirectors',
      office: WATER_SUPPLY_DIRECTORS,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2024,
    },
    {
      id: 'mo-2024-april-hospitalDirectors',
      office: HOSPITAL_DIRECTORS,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2024,
    },
    {
      id: 'mo-2024-april-ambulanceDirectors',
      office: AMBULANCE_DIRECTORS,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2024,
    },
  ],
};
