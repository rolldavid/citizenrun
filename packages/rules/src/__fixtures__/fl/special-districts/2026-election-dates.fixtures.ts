// The Division of Elections' key election dates for 2026: the November 3 general election, at
// which the district boards are elected (s. 100.031).
import type { RulesFixture } from '../../../types.ts';
import { ELECTION_DATES_2026 } from './calendars.ts';
import { FIRE_COMMISSIONER, SOIL_SUPERVISOR } from './offices.ts';

const GENERAL = 'General Election 2026 … Election Day: November 3, 2026';

export const fixture: RulesFixture = {
  state: 'FL',
  source: ELECTION_DATES_2026,
  contests: [
    {
      id: 'fl-2026-contests-fire-commissioners',
      office: FIRE_COMMISSIONER,
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'general', party: null }],
      quote: GENERAL,
    },
    {
      id: 'fl-2026-contests-soil-supervisors',
      office: SOIL_SUPERVISOR,
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'general', party: null }],
      quote: GENERAL,
    },
  ],
  cases: [],
};
