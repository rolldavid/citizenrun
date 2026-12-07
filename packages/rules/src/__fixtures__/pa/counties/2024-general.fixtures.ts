// The Department of State's 2024 calendar: an even year's general primary and general election,
// at which no county officer is elected (county officers are elected at the municipal elections,
// Pa. Const. art. IX, sec. 4), so a county office has no contest in 2024.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, DAYS_2024 } from './calendars.ts';
import { BERKS_COMMISSIONERS, BERKS_SHERIFF } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'PA',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'pa-2024-general-county-commissioners-not-up',
      office: BERKS_COMMISSIONERS,
      year: 2024,
      expect: [],
      quote: DAYS_2024,
    },
    {
      id: 'pa-2024-general-county-sheriff-not-up',
      office: BERKS_SHERIFF,
      year: 2024,
      expect: [],
      quote: DAYS_2024,
    },
  ],
  cases: [],
};
