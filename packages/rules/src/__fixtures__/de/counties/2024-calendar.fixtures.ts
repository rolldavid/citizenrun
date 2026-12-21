// The presidential-year county offices' 2024 primary of 10 September and general election of 5
// November, as the Department of Elections' 2024 election calendar publishes them. September 1,
// 2024 was a Sunday and September 2 Labor Day: the calendar moves the unaffiliated candidates'
// deadline to Tuesday, September 3.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, calendarFixture } from './calendars.ts';
import { PRESIDENTIAL_OFFICES } from './offices.ts';

export const fixture: RulesFixture = calendarFixture(
  CALENDAR_2024,
  {
    year: 2024,
    primary: '2024-09-10',
    general: '2024-11-05',
    days: 'September 10, 2024 State Primary Election Polls open from 7 a.m. to 8 p.m. … November 5, 2024 2024 General Election Polls open from 7 a.m. to 8 p.m.',
    notice: {
      track: 'party_primary',
      closesOn: '2024-07-09',
      closesTime: '12:00',
      withdrawalDeadline: '2024-07-12',
    },
    noticeQuote:
      'July 9, 2024 at 12 noon DEADLINE to file for a statewide office with the State Election Commissioner and for all other offices with the Department of Elections office for the county in which the candidate resides. … July 12, 2024 at 4:30 p.m. DEADLINE for filed candidates to withdraw without forfeiting filing fees.',
    unaffiliated: {
      track: 'independent',
      closesOn: '2024-09-03',
      petitionOpens: '2024-01-01',
      petitionDue: '2024-09-03',
    },
    writeIn: { track: 'write_in', closesOn: '2024-09-20', closesTime: '16:30' },
    generalQuote:
      'January 1, 2024 through July 15, 2024 Persons desiring to appear on the ballot in the 2024 General Election as unaffiliated with a political party may begin to circulate petitions and have petitions executed. … September 3, 2024 at 4:30 p.m. DEADLINE for unaffiliated candidates to submit sworn declaration of non-affiliation and nominating petitions for Statewide elective office to the State Election Commissioner, and for all other elective offices to the respective Department of Elections County Office. … September 20, 2024 at 4:30 p.m. DEADLINE for a person, for the November 5, 2024 General Election, to file a Write-In Candidate Declaration Form for Statewide Offices with the State Election Commissioner and for all other offices (General Assembly and county) with the respective County Office in which the election is to be held.',
  },
  PRESIDENTIAL_OFFICES,
);
