// The midterm county offices' 2022 primary of 13 September and general election of 8 November, as
// the Department of Elections' 2022 election calendar publishes them.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022, calendarFixture } from './calendars.ts';
import { MIDTERM_OFFICES } from './offices.ts';

export const fixture: RulesFixture = calendarFixture(
  CALENDAR_2022,
  {
    year: 2022,
    primary: '2022-09-13',
    general: '2022-11-08',
    days: 'September 13, 2022 Primary Election Polls open from 7 a.m. to 8 p.m. … November 8, 2022 General Election Polls open from 7 a.m. to 8 p.m.',
    notice: {
      track: 'party_primary',
      closesOn: '2022-07-12',
      closesTime: '12:00',
      withdrawalDeadline: '2022-07-15',
    },
    noticeQuote:
      'July 12, 2022 at 12 noon DEADLINE to file for a statewide office with the State Election Commissioner and for all other offices with the Department of Elections office for the county in which the candidate resides. … July 15, 2022 at 4:30 p.m. DEADLINE for filed candidates to withdraw or file for a different office without forfeiting filing fees.',
    unaffiliated: {
      track: 'independent',
      closesOn: '2022-09-01',
      petitionOpens: '2022-01-01',
      petitionDue: '2022-09-01',
    },
    writeIn: { track: 'write_in', closesOn: '2022-09-20', closesTime: '16:30' },
    generalQuote:
      'January 1, 2022 through July 15, 2022 Persons running as unaffiliated with a political party may begin to circulate petitions and have petitions executed. … September 1, 2022 at 4:30 p.m. DEADLINE for unaffiliated candidates to submit sworn declaration of non-affiliation and nominating petitions for Statewide elective office to the State Election Commissioner, and for all other elective offices to the respective Department of Elections County Office. … September 20, 2022 at 4:30 p.m. DEADLINE for people to file a Write-In Candidate Declaration Form for Statewide Offices with the State Election Commissioner and for all other offices (General Assembly and county) with the respective County Office in which the election is to be held.',
  },
  MIDTERM_OFFICES,
);
