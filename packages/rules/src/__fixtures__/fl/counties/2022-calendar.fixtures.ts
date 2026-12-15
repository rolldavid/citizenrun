// The Division of Elections' 2022-2023 calendar: the August 23 primary and November 8 general
// election of 2022, the county qualifying period from noon June 13 to noon June 17 and the 20th
// circuit's state attorney and public defender period from noon April 25 to noon April 29, with
// their petition deadlines (ss. 99.061 and 99.095).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022, partisanCases, partisanYear } from './calendars.ts';
import {
  COLLIER_COMMISSIONER_DISTRICT_2,
  PUBLIC_DEFENDER_20,
  STATE_ATTORNEY_20,
} from './offices.ts';

const DATES = 'Primary Election Day August 23, 2022 General Election Day November 8, 2022';
const COUNTY =
  'U.S. Senator, Representative in Congress, Governor, Attorney General, Chief Financial Officer, Commissioner of Agriculture, State Senator, State Representative, County Office, and Multi-Special Districts Noon, June 13 - Noon, June 17 May 16 (Mon) Deadline to qualify by petition for candidates for U.S. Senator, U.S. Representative, Governor, Attorney General, Chief Financial Office, Commissioner of Agriculture, state senator, state representative, multicounty, county and district offices';
const STATE_ATTORNEY =
  'Judicial, State Attorney (6th and 20th Judicial Circuit Only), Public Defender (20th Judicial Circuit Only), Justice of the Supreme Court, District Court of Appeal, Circuit Court Judges Noon, April 25 - Noon, April 29 March 28 (Mon) Deadline to qualify by petition method for candidates for judicial, state attorney and public defender offices';
const YEAR = partisanYear('2022-08-23', '2022-11-08');
const COUNTY_PERIOD = {
  primary: '2022-08-23',
  general: '2022-11-08',
  opensOn: '2022-06-13',
  closesOn: '2022-06-17',
  petitionDue: '2022-05-16',
} as const;
const STATE_ATTORNEY_PERIOD = {
  primary: '2022-08-23',
  general: '2022-11-08',
  opensOn: '2022-04-25',
  closesOn: '2022-04-29',
  petitionDue: '2022-03-28',
} as const;

export const fixture: RulesFixture = {
  state: 'FL',
  source: CALENDAR_2022,
  contests: [
    {
      id: 'fl-2022-collier-commissioner-district-2-contests',
      office: COLLIER_COMMISSIONER_DISTRICT_2,
      year: 2022,
      expect: YEAR,
      quote: DATES,
    },
    {
      id: 'fl-2022-state-attorney-20-contests',
      office: STATE_ATTORNEY_20,
      year: 2022,
      expect: YEAR,
      quote: DATES,
    },
  ],
  cases: [
    ...partisanCases(
      'fl-2022-collier-commissioner-district-2',
      COLLIER_COMMISSIONER_DISTRICT_2,
      COUNTY_PERIOD,
      COUNTY,
    ),
    ...partisanCases(
      'fl-2022-state-attorney-20',
      STATE_ATTORNEY_20,
      STATE_ATTORNEY_PERIOD,
      STATE_ATTORNEY,
    ),
    ...partisanCases(
      'fl-2022-public-defender-20',
      PUBLIC_DEFENDER_20,
      STATE_ATTORNEY_PERIOD,
      STATE_ATTORNEY,
    ),
  ],
};
