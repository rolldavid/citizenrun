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
  US_SENATOR,
} from './offices.ts';

// The State Election Commission's 2020 election calendar, as its general election calendars page
// lists it.
export const fixture: RulesFixture = calendarFixture({
  year: 2020,
  source: {
    title: '2020 Election Calendar',
    url: 'https://scvotes.gov/wp-content/uploads/2022/07/2020-Election-Calendar-scVOTES-2020-09-21.pdf',
    retrievedOn: '2026-12-09',
    sha256: 'b9397868d038dd50047438a869503c88b669693b6c5fd02cfade88817df0f55e',
  },
  dates: {
    primary: '2020-06-09',
    runoff: '2020-06-23',
    general: '2020-11-03',
    opensOn: '2020-03-16',
    closesOn: '2020-03-30',
    petitionDue: '2020-07-15',
  },
  quotes: {
    contests:
      'June 9 Statewide Primaries. Polls open 7:00 a.m. until 7:00 p.m. June 23 Primary Runoffs. Polls open 7:00 a.m. until 7:00 p.m. November 3 General Election. Polls open 7:00 a.m. until 7:00 p.m.',
    filing:
      'March 16 12:00 noon Filing opens for all candidates seeking a political party nomination for the following offices in the 2020 General Election: - U.S. Senate - U.S. House of Representatives - State Senate - State House of Representatives March 30 12:00 noon Candidate filing closes.',
    petition:
      'July 15 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot.',
  },
  governorYear: false,
  up: [US_SENATOR, US_REPRESENTATIVE, SENATOR, REPRESENTATIVE],
  notUp: [GOVERNOR, SECRETARY_OF_STATE, TREASURER, ATTORNEY_GENERAL, COMPTROLLER_GENERAL, COMMISSIONER_OF_AGRICULTURE],
});
