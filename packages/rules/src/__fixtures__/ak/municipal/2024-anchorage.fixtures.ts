// Anchorage's regular election of 2024-04-02, as its clerk's results page publishes it.
import type { RulesFixture } from '../../../types.ts';
import { ANCHORAGE_RESULTS } from './calendars.ts';
import { ANCHORAGE_MAYOR } from './offices.ts';

const CONTEST = { date: '2024-04-02', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AK',
  source: ANCHORAGE_RESULTS,
  contests: [
    {
      id: 'ak-2024-anchorage-mayor',
      office: ANCHORAGE_MAYOR,
      year: 2024,
      expect: [CONTEST],
      quote: 'April 2, 2024',
    },
  ],
  cases: [],
};
