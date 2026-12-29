// The general municipal election of April 7, 2026 for even-year county emergency services boards.
import type { RulesFixture } from '../../../types.ts';
import { EMERGENCY_SERVICES_BOARD_EVEN } from './offices.ts';

const APRIL_2026 =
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
      id: 'mo-2026-contests-emergencyServicesBoardEven',
      office: EMERGENCY_SERVICES_BOARD_EVEN,
      year: 2026,
      expect: [CONTEST],
      quote: APRIL_2026,
    },
  ],
  cases: [
    {
      id: 'mo-2026-april-emergencyServicesBoardEven',
      office: EMERGENCY_SERVICES_BOARD_EVEN,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2026,
    },
  ],
};
