// The general municipal election of April 8, 2025 for odd-year county emergency services boards.
import type { RulesFixture } from '../../../types.ts';
import { EMERGENCY_SERVICES_BOARD_ODD } from './offices.ts';

const APRIL_2025 =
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
      id: 'mo-2025-contests-emergencyServicesBoardOdd',
      office: EMERGENCY_SERVICES_BOARD_ODD,
      year: 2025,
      expect: [CONTEST],
      quote: APRIL_2025,
    },
  ],
  cases: [
    {
      id: 'mo-2025-april-emergencyServicesBoardOdd',
      office: EMERGENCY_SERVICES_BOARD_ODD,
      contest: CONTEST,
      expect: [WINDOW],
      quote: APRIL_2025,
    },
  ],
};
