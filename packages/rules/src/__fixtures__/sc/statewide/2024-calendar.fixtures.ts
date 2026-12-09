import type { RulesFixture } from '../../../types.ts';
import { calendarFixture } from './calendar.ts';
import {
  ATTORNEY_GENERAL,
  COMMISSIONER_OF_AGRICULTURE,
  COMPTROLLER_GENERAL,
  GOVERNOR,
  REPRESENTATIVE,
  SECRETARY_OF_STATE,
  SENATOR,
  TREASURER,
  US_REPRESENTATIVE,
} from './offices.ts';

// The State Election Commission's 2024 election calendar, as its general election calendars page
// lists it.
export const fixture: RulesFixture = calendarFixture({
  year: 2024,
  source: {
    title: '2024 Election Calendar',
    url: 'https://scvotes.gov/wp-content/uploads/2024/11/2024-Election-Calendar-scVOTES-2024-11-15.pdf',
    retrievedOn: '2026-12-09',
    sha256: 'ee0136d0e42fff988acbabaeaf9f8e670ffb04655319cc244384bf5c402895c2',
  },
  dates: {
    primary: '2024-06-11',
    runoff: '2024-06-25',
    general: '2024-11-05',
    opensOn: '2024-03-16',
    closesOn: '2024-04-01',
    petitionDue: '2024-07-15',
  },
  quotes: {
    contests:
      'June 11 Statewide Primaries. Polls open 7:00 a.m. until 7:00 p.m. June 25 Primary Runoffs. Polls open 7:00 a.m. until 7:00 p.m. November 5 General Election Day. Polls open 7:00 a.m. until 7:00 p.m.',
    filing:
      'March 16 12:00 noon Filing opens for candidates seeking political party nominations for: U.S. House of Representatives State Senate State House of Representatives April 1 12:00 noon Candidate filing closes.',
    petition:
      'July 15 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot.',
  },
  governorYear: false,
  up: [US_REPRESENTATIVE, SENATOR, REPRESENTATIVE],
  notUp: [GOVERNOR, SECRETARY_OF_STATE, TREASURER, ATTORNEY_GENERAL, COMPTROLLER_GENERAL, COMMISSIONER_OF_AGRICULTURE],
});
