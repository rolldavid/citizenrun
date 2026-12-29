// The general municipal election of April 2, 2024 for even-year county emergency services boards.
import type { RulesFixture } from '../../../types.ts';
import { EMERGENCY_SERVICES_BOARD_EVEN } from './offices.ts';

const APRIL_2024 =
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
      id: 'mo-2024-contests-emergencyServicesBoardEven',
      office: EMERGENCY_SERVICES_BOARD_EVEN,
      year: 2024,
      expect: [CONTEST],
      quote: APRIL_2024,
    },
  ],
  cases: [
    {
      id: 'mo-2024-april-emergencyServicesBoardEven',
      office: EMERGENCY_SERVICES_BOARD_EVEN,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2024,
    },
  ],
};
