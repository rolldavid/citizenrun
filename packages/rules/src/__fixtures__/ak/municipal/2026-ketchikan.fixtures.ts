// Ketchikan's regular municipal election of 2026-10-06 (Ketchikan City Charter § 10-1, the first
// Tuesday in October every year), as its clerk's elections page publishes it.
import type { RulesFixture } from '../../../types.ts';
import { KETCHIKAN_2026 } from './calendars.ts';
import { KETCHIKAN_COUNCIL } from './offices.ts';

const CONTEST = { date: '2026-10-06', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AK',
  source: KETCHIKAN_2026,
  contests: [
    {
      id: 'ak-2026-ketchikan-council',
      office: KETCHIKAN_COUNCIL,
      year: 2026,
      expect: [CONTEST],
      quote: 'October 6, 2026 Regular Municipal Election',
    },
  ],
  cases: [],
};
