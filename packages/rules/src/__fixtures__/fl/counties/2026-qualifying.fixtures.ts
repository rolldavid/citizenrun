// The Division of Elections' qualifying page for 2026: the 20th circuit's state attorney and public
// defender period from noon April 20 to noon April 24, the county period from noon June 8 to noon
// June 12, and their petition deadlines (ss. 99.061 and 99.095), on the August 18 primary and the
// November 3 general election.
import type { RulesFixture } from '../../../types.ts';
import { QUALIFYING_2026, partisanCases } from './calendars.ts';
import {
  COLLIER_COMMISSIONER_DISTRICT_4,
  PUBLIC_DEFENDER_20,
  STATE_ATTORNEY_20,
} from './offices.ts';

const COUNTY =
  '2nd Qualifying Period for 2026 (CLOSED): Federal (U.S. Representative in Congress), Governor, Cabinet (Attorney General, Commissioner of Agriculture, and Chief Financial Officer), State Senator (even numbered districts), State Representative, County Office and Special District Office Noon, Monday, June 8, 2026 – Noon, Friday, June 12, 2026 Noon, May 11, 2026 – Representative in Congress, Governor and Cabinet, State Senate, State Representative, County, School Board, and Multi-County Special District';
const STATE_ATTORNEY =
  '1st Qualifying Period for 2026 (CLOSED): Federal (U.S. Senator), State Attorney (Judicial Circuit 20th only), Public Defender (Judicial Circuit 20th only), Judicial Office (i.e., Justice of the Supreme Court, District Court of Appeal Judge, Circuit Court Judge, and County Court Judge*) Noon, Monday, April 20, 2026 – Noon, Friday, April 24, 2026 Noon, March 23, 2026 – United States Senator, Circuit Court Judge, State Attorney (20th Judicial Circuit) and Public Defender (20th Judicial Circuit)';
const COUNTY_PERIOD = {
  primary: '2026-08-18',
  general: '2026-11-03',
  opensOn: '2026-06-08',
  closesOn: '2026-06-12',
  petitionDue: '2026-05-11',
} as const;
const STATE_ATTORNEY_PERIOD = {
  primary: '2026-08-18',
  general: '2026-11-03',
  opensOn: '2026-04-20',
  closesOn: '2026-04-24',
  petitionDue: '2026-03-23',
} as const;

export const fixture: RulesFixture = {
  state: 'FL',
  source: QUALIFYING_2026,
  contests: [],
  cases: [
    ...partisanCases(
      'fl-2026-collier-commissioner-district-4',
      COLLIER_COMMISSIONER_DISTRICT_4,
      COUNTY_PERIOD,
      COUNTY,
    ),
    ...partisanCases(
      'fl-2026-state-attorney-20',
      STATE_ATTORNEY_20,
      STATE_ATTORNEY_PERIOD,
      STATE_ATTORNEY,
    ),
    ...partisanCases(
      'fl-2026-public-defender-20',
      PUBLIC_DEFENDER_20,
      STATE_ATTORNEY_PERIOD,
      STATE_ATTORNEY,
    ),
  ],
};
