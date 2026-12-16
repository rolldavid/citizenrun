// The midterm county offices' 2026 primary of 15 September and general election of 3 November, as
// the Department of Elections' 2026 election calendar publishes them. September 20, 2026 was a
// Sunday: the calendar moves the write-in declaration deadline to Monday, September 21.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, calendarFixture } from './calendars.ts';
import { MIDTERM_OFFICES } from './offices.ts';

export const fixture: RulesFixture = calendarFixture(
  CALENDAR_2026,
  {
    year: 2026,
    primary: '2026-09-15',
    general: '2026-11-03',
    days: 'September 15, 2026 State Primary Election Polls open from 7 a.m. to 8 p.m. … November 3, 2026 2026 General Election Polls open from 7 a.m. to 8 p.m.',
    notice: {
      track: 'party_primary',
      closesOn: '2026-07-14',
      closesTime: '12:00',
      withdrawalDeadline: '2026-07-17',
    },
    noticeQuote:
      'July 14, 2026 at 12 noon DEADLINE to file for a statewide office with the State Election Commissioner and for all other offices with the Department of Elections office for the county in which the candidate resides. … July 17, 2026 at 4:30 p.m. DEADLINE for filed candidates to withdraw without forfeiting filing fees.',
    unaffiliated: {
      track: 'independent',
      closesOn: '2026-09-01',
      petitionOpens: '2026-01-01',
      petitionDue: '2026-09-01',
    },
    writeIn: { track: 'write_in', closesOn: '2026-09-21', closesTime: '16:30' },
    generalQuote:
      'January 1, 2026 through July 15, 2026 Persons desiring to appear on the ballot in the 2026 General Election as unaffiliated with a political party may begin to circulate petitions and have petitions executed. … September 1, 2026 at 4:30 p.m. DEADLINE for unaffiliated candidates to submit sworn declaration of non-affiliation and nominating petitions for Statewide elective office to the State Election Commissioner, and for all other elective offices to the respective Department of Elections County Office. … September 21, 2026 at 4:30 p.m. DEADLINE for a person, for the November 3, 2026 General Election, to file a Write-In Candidate Declaration Form for Statewide Offices with the State Election Commissioner and for all other offices (General Assembly and county) with the respective County Office in which the election is to be held.',
  },
  MIDTERM_OFFICES,
);
