// The Secretary of State's 2026 city and school election calendars: the June 2 election under SL
// 2025, ch 40 (5 p.m. on March 24, the Tuesday seventy days before) and the November 3 election
// under SL 2026, ch 35 (5 p.m. on August 18, the third Tuesday of August). The calendar cites
// SDCL 9-13-9's four-month rule for circulation (February 2 / July 3) where SDCL 9-13-37 sets
// January 1 / June 1 in even-numbered years, and gives August 18 as the November withdrawal
// deadline where SDCL 9-13-7.1 as amended gives the first Thursday after the filing deadline, so
// those overridden fields are verified in the unit test rather than asserted from this calendar.
import type { RulesFixture } from '../../../types.ts';
import { municipalCases } from './offices.ts';

const DATES =
  'Earliest date for a candidate to sign the declaration of candidacy, begin petition circulation, and ﬁle a petition (SDCL 9-13-9; 13-7-6; ARSD 5:02:08:11; 5:02:08:13). February 2nd July 3rd Deadline for a candidate to ﬁle nominating petitions or to withdraw their name from the ballot ( SDCL 9-13-7; 9- 13-37; 13-7-6). Registered mail is an acceptable option, if postmarked by the deadline date and time. Note: If only one candidate ﬁles, you do not need to have an election. Remember to issue certiﬁcates of election! (Tuesday) March 24th @ 5:00 PM (Tuesday) August 18th @ 5:00 PM';

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: 'South Dakota Secretary of State: 2026 City & School Election Calendars',
    url: 'https://sdsos.gov/elections-voting/upcoming-elections/municipal-school-information/City-School-Assets/Updated2026CitySchoolCalendars_v2.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'a337f1138b87c447a86887f6a895b63dd99faa2ff4f95059a12069cf0aa4f9c5',
  },
  contests: [],
  cases: [
    ...municipalCases(
      'sd-2026-muni-june',
      '2026-06-02',
      {
        closesOn: '2026-03-24',
        closesTime: '17:00',
        withdrawalDeadline: '2026-03-24',
      },
      DATES,
    ),
    ...municipalCases(
      'sd-2026-muni-november',
      '2026-11-03',
      { closesOn: '2026-08-18', closesTime: '17:00' },
      DATES,
    ),
  ],
};
