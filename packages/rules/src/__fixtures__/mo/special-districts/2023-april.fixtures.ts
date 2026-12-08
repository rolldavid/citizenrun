// The general municipal election of April 4, 2023: district filing opened December 6, 2022 and closed
// December 27, 2022 (the calendar's "First Day for Candidate Filing" and "Last Day for Candidate Filing").
import type { RulesFixture } from '../../../types.ts';
import {
  AMBULANCE_DIRECTORS,
  HOSPITAL_DIRECTORS,
  ROAD_COMMISSIONERS,
  WATER_SUPPLY_DIRECTORS,
} from './offices.ts';

/** The calendar's row: election day, style, last day to register, first and last day to file, certification. */
export const APRIL_2023 =
  'April 4, 2023 General Municipal Election Day March 8, 2023 December 6, 2022 December 27, 2022 January 24, 2023';

const CONTEST = { date: '2023-04-04', kind: 'general', party: null } as const;
const WINDOW = { track: 'nonpartisan', opensOn: '2022-12-06', closesOn: '2022-12-27' } as const;

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State: 2023 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2023cal',
    retrievedOn: '2026-12-07',
    sha256: '57c9fe1a1d407cb4286f708bcbc36d1f8bfb304941f8ca21eb02ce5c86af46d6',
  },
  contests: [
    {
      id: 'mo-2023-contests-waterSupplyDirectors',
      office: WATER_SUPPLY_DIRECTORS,
      year: 2023,
      expect: [CONTEST],
      quote: APRIL_2023,
    },
    {
      id: 'mo-2023-contests-roadCommissioners',
      office: ROAD_COMMISSIONERS,
      year: 2023,
      expect: [CONTEST],
      quote: APRIL_2023,
    },
  ],
  cases: [
    {
      id: 'mo-2023-april-waterSupplyDirectors',
      office: WATER_SUPPLY_DIRECTORS,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2023,
    },
    {
      id: 'mo-2023-april-hospitalDirectors',
      office: HOSPITAL_DIRECTORS,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2023,
    },
    {
      id: 'mo-2023-april-ambulanceDirectors',
      office: AMBULANCE_DIRECTORS,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2023,
    },
  ],
};
