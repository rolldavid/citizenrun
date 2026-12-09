// The general municipal election of April 8, 2025: district filing opened December 10, 2024 and closed
// December 31, 2024 (the calendar's "First Day for Candidate Filing" and "Last Day for Candidate Filing").
import type { RulesFixture } from '../../../types.ts';
import {
  AMBULANCE_DIRECTORS,
  HOSPITAL_DIRECTORS,
  ROAD_COMMISSIONERS,
  WATER_SUPPLY_DIRECTORS,
} from './offices.ts';

/** The calendar's row: election day, style, last day to register, first and last day to file, certification. */
export const APRIL_2025 =
  'April 8, 2025 General Municipal Election Day March 12, 2025 December 10, 2024 December 31, 2024 January 28, 2025';

const CONTEST = { date: '2025-04-08', kind: 'general', party: null } as const;
const WINDOW = { track: 'nonpartisan', opensOn: '2024-12-10', closesOn: '2024-12-31' } as const;

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State: 2025 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2025cal',
    retrievedOn: '2026-12-07',
    sha256: '187d7bc9f2fe4f1c1392759fa07e7bb3cfa9343c15704c8c4f10ca18391b1ec4',
  },
  contests: [
    {
      id: 'mo-2025-contests-waterSupplyDirectors',
      office: WATER_SUPPLY_DIRECTORS,
      year: 2025,
      expect: [CONTEST],
      quote: APRIL_2025,
    },
    {
      id: 'mo-2025-contests-roadCommissioners',
      office: ROAD_COMMISSIONERS,
      year: 2025,
      expect: [CONTEST],
      quote: APRIL_2025,
    },
  ],
  cases: [
    {
      id: 'mo-2025-april-waterSupplyDirectors',
      office: WATER_SUPPLY_DIRECTORS,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2025,
    },
    {
      id: 'mo-2025-april-hospitalDirectors',
      office: HOSPITAL_DIRECTORS,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2025,
    },
    {
      id: 'mo-2025-april-ambulanceDirectors',
      office: AMBULANCE_DIRECTORS,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2025,
    },
  ],
};
