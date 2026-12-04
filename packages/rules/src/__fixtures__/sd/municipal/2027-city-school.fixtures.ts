// The Secretary of State's 2027 city and school election calendars, published in November 2026:
// the June 8 election (petitions from February 8 to 5 p.m. on March 16, withdrawal by March 18)
// and the November 2 election (from July 2 to August 17, withdrawal by August 19).
import type { RulesFixture } from '../../../types.ts';
import { municipalCases } from './offices.ts';

const DATES =
  'Earliest date for a candidate to sign the declaration of candidacy, begin petition circulation, and file a petition (SDCL 9-13-9; 13-7-6; ARSD 5:02:08:11; 5:02:08:13). Cities: February 8 Schools: January 1 Cities: July 2 Schools: June 1 Deadline for a candidate to file nominating petitions or to withdraw their name from the ballot (SDCL 9-13-7; 9-13-7.1; 13-7-6; 13-7-7). Note: If only one candidate files, you do not need to have an election and do NOT need to publish notices. Remember to issue certificates of election! If you are having an election let your county auditor know. File: March 16 by 5 PM local Withdraw: March 18 Before 5 PM local File: August 17 Before 5 PM local Withdraw: August 19 Before 5 PM local';

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: 'South Dakota Secretary of State: 2027 City & School Election Calendars',
    url: 'https://sdsos.gov/elections-voting/upcoming-elections/municipal-school-information/City-School-Assets/2027_CitySchool_Election_Calendars_Final.pdf',
    retrievedOn: '2026-12-04',
    sha256: '2e69e54a9ed9fcde61ce80e76ff0382c719d4d62b63373c577155639550f07e2',
  },
  contests: [],
  cases: [
    ...municipalCases(
      'sd-2027-muni-june',
      '2027-06-08',
      {
        petitionOpens: '2027-02-08',
        closesOn: '2027-03-16',
        closesTime: '17:00',
        withdrawalDeadline: '2027-03-18',
      },
      DATES,
    ),
    ...municipalCases(
      'sd-2027-muni-november',
      '2027-11-02',
      {
        petitionOpens: '2027-07-02',
        closesOn: '2027-08-17',
        closesTime: '17:00',
        withdrawalDeadline: '2027-08-19',
      },
      DATES,
    ),
  ],
};
