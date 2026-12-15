// Anchorage's regular election of 2025-04-01, as its clerk's results page publishes it.
import type { RulesFixture } from '../../../types.ts';
import { ANCHORAGE_RESULTS } from './calendars.ts';
import { ANCHORAGE_MAYOR } from './offices.ts';

const CONTEST = { date: '2025-04-01', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AK',
  source: ANCHORAGE_RESULTS,
  contests: [
    {
      id: 'ak-2025-anchorage-mayor',
      office: ANCHORAGE_MAYOR,
      year: 2025,
      expect: [CONTEST],
      quote: 'April 1, 2025',
    },
  ],
  cases: [],
};
