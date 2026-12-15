// The Division of Elections' calendar updated 08/2020: the August 18 primary and November 3 general
// election of 2020, and the county office period from noon June 8 to noon June 12 with its petition
// deadline of May 11 (ss. 99.061(2) and 99.095), in which an elected superintendent qualifies.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2020, partisanYear, superintendentCases } from './calendars.ts';
import { LIBERTY_SUPERINTENDENT } from './offices.ts';

const DATES = 'Election Day August 18 … Election Day November 3';
const COUNTY =
  'State Senator, State Representative, County Office and Special Districts Noon, June 8 - Noon, June 12 … May 11 (Mon) Deadline for state senator, state representative, multicounty, county and district candidates (other than judicial, state attorney or public defender candidates) seeking to qualify by the petition method to submit their signed petitions to Supervisors of Elections.';

export const fixture: RulesFixture = {
  state: 'FL',
  source: CALENDAR_2020,
  contests: [
    {
      id: 'fl-2020-liberty-superintendent-contests',
      office: LIBERTY_SUPERINTENDENT,
      year: 2020,
      expect: partisanYear('2020-08-18', '2020-11-03'),
      quote: DATES,
    },
  ],
  cases: superintendentCases(
    'fl-2020-liberty-superintendent',
    LIBERTY_SUPERINTENDENT,
    {
      primary: '2020-08-18',
      general: '2020-11-03',
      opensOn: '2020-06-08',
      closesOn: '2020-06-12',
      petitionDue: '2020-05-11',
    },
    COUNTY,
  ),
};
