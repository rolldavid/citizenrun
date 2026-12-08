// The general municipal election of April 6, 2027: district filing opened December 15, 2026 and closed
// January 5, 2027 (the calendar's "First Day for Candidate Filing" and "Last Day for Candidate Filing").
import type { RulesFixture } from '../../../types.ts';
import {
  AMBULANCE_DIRECTORS,
  HOSPITAL_DIRECTORS,
  ROAD_COMMISSIONERS,
  WATER_SUPPLY_DIRECTORS,
} from './offices.ts';

/** The calendar's row: election day, style, last day to register, first and last day to file, certification. */
export const APRIL_2027 =
  'April 6, 2027 General Municipal Election Day March 10, 2027 December 15, 2026 January 5, 2027 January 26, 2027';

const CONTEST = { date: '2027-04-06', kind: 'general', party: null } as const;
const WINDOW = { track: 'nonpartisan', opensOn: '2026-12-15', closesOn: '2027-01-05' } as const;

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State: 2027 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2027cal',
    retrievedOn: '2026-12-07',
    sha256: '944c77ffc9a514286127837d303865599a5567218e6ab30ba87d9e4b8df11dd6',
  },
  contests: [
    {
      id: 'mo-2027-contests-waterSupplyDirectors',
      office: WATER_SUPPLY_DIRECTORS,
      year: 2027,
      expect: [CONTEST],
      quote: APRIL_2027,
    },
    {
      id: 'mo-2027-contests-roadCommissioners',
      office: ROAD_COMMISSIONERS,
      year: 2027,
      expect: [CONTEST],
      quote: APRIL_2027,
    },
  ],
  cases: [
    {
      id: 'mo-2027-april-waterSupplyDirectors',
      office: WATER_SUPPLY_DIRECTORS,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2027,
    },
    {
      id: 'mo-2027-april-hospitalDirectors',
      office: HOSPITAL_DIRECTORS,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2027,
    },
    {
      id: 'mo-2027-april-ambulanceDirectors',
      office: AMBULANCE_DIRECTORS,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2027,
    },
  ],
};
