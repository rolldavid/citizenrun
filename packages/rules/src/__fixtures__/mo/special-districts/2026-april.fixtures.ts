// The general municipal election of April 7, 2026: district filing opened December 9, 2025 and closed
// December 30, 2025 (the calendar's "First Day for Candidate Filing" and "Last Day for Candidate Filing").
import type { RulesFixture } from '../../../types.ts';
import {
  AMBULANCE_DIRECTORS,
  HOSPITAL_DIRECTORS,
  ROAD_COMMISSIONERS,
  WATER_SUPPLY_DIRECTORS,
} from './offices.ts';

/** The calendar's row: election day, style, last day to register, first and last day to file, certification. */
export const APRIL_2026 =
  'April 7, 2026 General Municipal Election Day March 11, 2026 December 9, 2025 December 30, 2025 January 27, 2026';

const CONTEST = { date: '2026-04-07', kind: 'general', party: null } as const;
const WINDOW = { track: 'nonpartisan', opensOn: '2025-12-09', closesOn: '2025-12-30' } as const;

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State: 2026 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2026cal',
    retrievedOn: '2026-12-07',
    sha256: '31aba5e8da6d670fafdfc060de6040e1a6f018f9b2a0cf564ac4418a6accfebc',
  },
  contests: [
    {
      id: 'mo-2026-contests-waterSupplyDirectors',
      office: WATER_SUPPLY_DIRECTORS,
      year: 2026,
      expect: [CONTEST],
      quote: APRIL_2026,
    },
    {
      id: 'mo-2026-contests-roadCommissioners',
      office: ROAD_COMMISSIONERS,
      year: 2026,
      expect: [CONTEST],
      quote: APRIL_2026,
    },
  ],
  cases: [
    {
      id: 'mo-2026-april-waterSupplyDirectors',
      office: WATER_SUPPLY_DIRECTORS,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2026,
    },
    {
      id: 'mo-2026-april-hospitalDirectors',
      office: HOSPITAL_DIRECTORS,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2026,
    },
    {
      id: 'mo-2026-april-ambulanceDirectors',
      office: AMBULANCE_DIRECTORS,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2026,
    },
  ],
};
