// The general municipal election of April 5, 2022: district filing opened December 7, 2021 and closed
// December 28, 2021 (the calendar's "First Day for Candidate Filing" and "Last Day for Candidate Filing").
import type { RulesFixture } from '../../../types.ts';
import {
  AMBULANCE_DIRECTORS,
  HOSPITAL_DIRECTORS,
  ROAD_COMMISSIONERS,
  WATER_SUPPLY_DIRECTORS,
} from './offices.ts';

/** The calendar's row: election day, style, last day to register, first and last day to file, certification. */
export const APRIL_2022 =
  'April 5, 2022 General Municipal Election Day March 9, 2022 December 7, 2021 December 28, 2021 January 25, 2022';

const CONTEST = { date: '2022-04-05', kind: 'general', party: null } as const;
const WINDOW = { track: 'nonpartisan', opensOn: '2021-12-07', closesOn: '2021-12-28' } as const;

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State: 2022 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2022cal',
    retrievedOn: '2026-12-07',
    sha256: '2b77ec57bee8290c2df7d245d3afc697c62c1befb5354d4f1e48a754b3d2ccba',
  },
  contests: [
    {
      id: 'mo-2022-contests-waterSupplyDirectors',
      office: WATER_SUPPLY_DIRECTORS,
      year: 2022,
      expect: [CONTEST],
      quote: APRIL_2022,
    },
    {
      id: 'mo-2022-contests-roadCommissioners',
      office: ROAD_COMMISSIONERS,
      year: 2022,
      expect: [CONTEST],
      quote: APRIL_2022,
    },
  ],
  cases: [
    {
      id: 'mo-2022-april-waterSupplyDirectors',
      office: WATER_SUPPLY_DIRECTORS,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2022,
    },
    {
      id: 'mo-2022-april-hospitalDirectors',
      office: HOSPITAL_DIRECTORS,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2022,
    },
    {
      id: 'mo-2022-april-ambulanceDirectors',
      office: AMBULANCE_DIRECTORS,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2022,
    },
  ],
};
