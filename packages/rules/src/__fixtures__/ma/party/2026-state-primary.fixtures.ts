// 2026: a state primary and a state election, and no presidential primary, so no ward or town
// committee is elected (the Town of Uxbridge's 2026 election calendar).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, WARD_TOWN_COMMITTEE_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MA',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'ma-2026-ward-town-committee-contests',
      office: WARD_TOWN_COMMITTEE_MEMBER,
      year: 2026,
      expect: [],
      quote:
        'Tuesday, May 19, 2026, Annual Town Election Day … Tuesday, September 1, 2026, State Primary Election Day … Tuesday, November 3, 2026 State Election Day',
    },
  ],
  cases: [],
};
