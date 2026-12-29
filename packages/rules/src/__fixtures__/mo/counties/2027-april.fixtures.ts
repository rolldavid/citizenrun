// The general municipal election of April 6, 2027 for odd-year county emergency services boards.
import type { RulesFixture } from '../../../types.ts';
import { EMERGENCY_SERVICES_BOARD_ODD } from './offices.ts';

const APRIL_2027 =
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
      id: 'mo-2027-contests-emergencyServicesBoardOdd',
      office: EMERGENCY_SERVICES_BOARD_ODD,
      year: 2027,
      expect: [CONTEST],
      quote: APRIL_2027,
    },
  ],
  cases: [
    {
      id: 'mo-2027-april-emergencyServicesBoardOdd',
      office: EMERGENCY_SERVICES_BOARD_ODD,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2027,
    },
  ],
};
