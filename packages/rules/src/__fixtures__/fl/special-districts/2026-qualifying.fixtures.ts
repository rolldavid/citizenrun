// The 2026 special district qualifying period as the Division of Elections' qualifying page
// publishes it: from noon Monday June 8 to noon Friday June 12, petitions due by noon May 11, for
// the November 3 general election.
import type { RulesFixture } from '../../../types.ts';
import { QUALIFYING_2026, qualifyingCase } from './calendars.ts';
import { FIRE_COMMISSIONER, SOIL_SUPERVISOR } from './offices.ts';

const QUALIFYING =
  '2nd Qualifying Period for 2026 (CLOSED): Federal (U.S. Representative in Congress), Governor, Cabinet (Attorney General, Commissioner of Agriculture, and Chief Financial Officer), State Senator (even numbered districts), State Representative, County Office and Special District Office Noon, Monday, June 8, 2026 – Noon, Friday, June 12, 2026 … Noon, May 11, 2026 – Representative in Congress, Governor and Cabinet, State Senate, State Representative, County, School Board, and Multi-County Special District';
const PERIOD = {
  general: '2026-11-03',
  opensOn: '2026-06-08',
  closesOn: '2026-06-12',
  petitionDue: '2026-05-11',
} as const;

export const fixture: RulesFixture = {
  state: 'FL',
  source: QUALIFYING_2026,
  contests: [],
  cases: [
    qualifyingCase('fl-2026-general-fire-commissioners', FIRE_COMMISSIONER, PERIOD, QUALIFYING),
    qualifyingCase('fl-2026-general-soil-supervisors', SOIL_SUPERVISOR, PERIOD, QUALIFYING),
  ],
};
