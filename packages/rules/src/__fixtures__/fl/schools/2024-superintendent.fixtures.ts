// The Division of Elections' 2024-2025 calendar: the August 20 primary and November 5 general
// election of 2024, and the county office period from noon June 10 to noon June 14 with its
// petition deadline of May 13 (ss. 99.061(2) and 99.095), in which an elected superintendent
// qualifies.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, partisanYear, superintendentCases } from './calendars.ts';
import { LIBERTY_SUPERINTENDENT } from './offices.ts';

const DATES = 'PRIMARY ELECTION DAY August 20, 2024 … GENERAL ELECTION DAY November 5, 2024';
const COUNTY =
  'State Senator, State Representative, County Office and Special Districts Noon, June 10, 2024 - Noon, June 14, 2024 … May 13 (Mon) Deadline for state senator, state representative, multicounty, county and district candidates (other than judicial, state attorney or public defender candidates) seeking to qualify by the petition method to submit their signed petitions to Supervisors of Elections';

export const fixture: RulesFixture = {
  state: 'FL',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'fl-2024-liberty-superintendent-contests',
      office: LIBERTY_SUPERINTENDENT,
      year: 2024,
      expect: partisanYear('2024-08-20', '2024-11-05'),
      quote: DATES,
    },
  ],
  cases: superintendentCases(
    'fl-2024-liberty-superintendent',
    LIBERTY_SUPERINTENDENT,
    {
      primary: '2024-08-20',
      general: '2024-11-05',
      opensOn: '2024-06-10',
      closesOn: '2024-06-14',
      petitionDue: '2024-05-13',
    },
    COUNTY,
  ),
};
