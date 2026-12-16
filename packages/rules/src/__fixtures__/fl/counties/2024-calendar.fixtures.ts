// The Division of Elections' 2024-2025 calendar: the August 20 primary and November 5 general
// election of 2024, the county qualifying period from noon June 10 to noon June 14 and the state
// attorney and public defender period (circuits 1 to 19) from noon April 22 to noon April 26, with
// their petition deadlines (ss. 99.061 and 99.095).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, partisanCases, partisanYear } from './calendars.ts';
import {
  COLLIER_COMMISSIONER_DISTRICT_1,
  LIBERTY_CLERK_OF_COURT,
  LIBERTY_PROPERTY_APPRAISER,
  LIBERTY_SHERIFF,
  LIBERTY_SUPERVISOR_OF_ELECTIONS,
  LIBERTY_TAX_COLLECTOR,
  PUBLIC_DEFENDER_11,
  STATE_ATTORNEY_11,
} from './offices.ts';

const DATES = 'PRIMARY ELECTION DAY August 20, 2024 GENERAL ELECTION DAY November 5, 2024';
const COUNTY =
  'State Senator, State Representative, County Office and Special Districts Noon, June 10, 2024 - Noon, June 14, 2024 May 13 (Mon) Deadline for state senator, state representative, multicounty, county and district candidates (other than judicial, state attorney or public defender candidates) seeking to qualify by the petition method to submit their signed petitions to Supervisors of Elections';
const STATE_ATTORNEY =
  'State Attorney (Judicial Circuits 1- 19), Public Defender (Judicial Circuits 1 -19) Noon, April 22, 2024 - Noon, April 26, 2024 March 25 (Mon) Deadline for federal, judicial, state attorney and public defender candidates seeking to qualify by the petition method to submit their signed petitions to Supervisors of Elections';
const YEAR = partisanYear('2024-08-20', '2024-11-05');
const COUNTY_PERIOD = {
  primary: '2024-08-20',
  general: '2024-11-05',
  opensOn: '2024-06-10',
  closesOn: '2024-06-14',
  petitionDue: '2024-05-13',
} as const;
const STATE_ATTORNEY_PERIOD = {
  primary: '2024-08-20',
  general: '2024-11-05',
  opensOn: '2024-04-22',
  closesOn: '2024-04-26',
  petitionDue: '2024-03-25',
} as const;

const COUNTY_OFFICES = [
  ['liberty-sheriff', LIBERTY_SHERIFF],
  ['liberty-property-appraiser', LIBERTY_PROPERTY_APPRAISER],
  ['liberty-tax-collector', LIBERTY_TAX_COLLECTOR],
  ['liberty-supervisor-of-elections', LIBERTY_SUPERVISOR_OF_ELECTIONS],
  ['liberty-clerk-of-the-circuit-court', LIBERTY_CLERK_OF_COURT],
  ['collier-commissioner-district-1', COLLIER_COMMISSIONER_DISTRICT_1],
] as const;

export const fixture: RulesFixture = {
  state: 'FL',
  source: CALENDAR_2024,
  contests: [
    ...COUNTY_OFFICES.map(([name, office]) => ({
      id: `fl-2024-${name}-contests`,
      office,
      year: 2024,
      expect: YEAR,
      quote: DATES,
    })),
    {
      id: 'fl-2024-state-attorney-11-contests',
      office: STATE_ATTORNEY_11,
      year: 2024,
      expect: YEAR,
      quote: DATES,
    },
  ],
  cases: [
    ...COUNTY_OFFICES.flatMap(([name, office]) =>
      partisanCases(`fl-2024-${name}`, office, COUNTY_PERIOD, COUNTY),
    ),
    ...partisanCases(
      'fl-2024-state-attorney-11',
      STATE_ATTORNEY_11,
      STATE_ATTORNEY_PERIOD,
      STATE_ATTORNEY,
    ),
    ...partisanCases(
      'fl-2024-public-defender-11',
      PUBLIC_DEFENDER_11,
      STATE_ATTORNEY_PERIOD,
      STATE_ATTORNEY,
    ),
  ],
};
