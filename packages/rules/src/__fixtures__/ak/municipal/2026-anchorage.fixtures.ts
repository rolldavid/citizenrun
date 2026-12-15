// Anchorage's regular election of 2026-04-07, as its clerk's results page publishes it.
import type { RulesFixture } from '../../../types.ts';
import { ANCHORAGE_RESULTS } from './calendars.ts';
import { ANCHORAGE_MAYOR } from './offices.ts';

const CONTEST = { date: '2026-04-07', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AK',
  source: ANCHORAGE_RESULTS,
  contests: [
    {
      id: 'ak-2026-anchorage-mayor',
      office: ANCHORAGE_MAYOR,
      year: 2026,
      expect: [CONTEST],
      quote: 'April 7, 2026 Regular Municipal Election',
    },
  ],
  cases: [],
};
