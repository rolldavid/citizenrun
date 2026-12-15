// The Division of Elections' key election dates for 2026: the August 18 primary and the November 3
// general election (ss. 100.061 and 100.031).
import type { RulesFixture } from '../../../types.ts';
import { ELECTION_DATES_2026, partisanYear } from './calendars.ts';
import { COLLIER_COMMISSIONER_DISTRICT_4, STATE_ATTORNEY_20 } from './offices.ts';

const DATES = 'Election Day: August 18, 2026 Election Day: November 3, 2026';
const YEAR = partisanYear('2026-08-18', '2026-11-03');

export const fixture: RulesFixture = {
  state: 'FL',
  source: ELECTION_DATES_2026,
  contests: [
    {
      id: 'fl-2026-collier-commissioner-district-4-contests',
      office: COLLIER_COMMISSIONER_DISTRICT_4,
      year: 2026,
      expect: YEAR,
      quote: DATES,
    },
    {
      id: 'fl-2026-state-attorney-20-contests',
      office: STATE_ATTORNEY_20,
      year: 2026,
      expect: YEAR,
      quote: DATES,
    },
  ],
  cases: [],
};
