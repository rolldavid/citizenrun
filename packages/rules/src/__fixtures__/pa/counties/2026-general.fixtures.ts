// The Department of State's 2026 calendar: an even year's general primary and general election,
// at which no county officer is elected (county officers are elected at the municipal elections,
// Pa. Const. art. IX, sec. 4), so a county office has no contest in 2026.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, DAYS_2026 } from './calendars.ts';
import { BERKS_COMMISSIONERS, BERKS_SHERIFF } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'PA',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'pa-2026-general-county-commissioners-not-up',
      office: BERKS_COMMISSIONERS,
      year: 2026,
      expect: [],
      quote: DAYS_2026,
    },
    {
      id: 'pa-2026-general-county-sheriff-not-up',
      office: BERKS_SHERIFF,
      year: 2026,
      expect: [],
      quote: DAYS_2026,
    },
  ],
  cases: [],
};
