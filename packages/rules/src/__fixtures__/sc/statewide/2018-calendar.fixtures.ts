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

// The State Election Commission's 2018 election calendar, as its general election calendars page
// lists it.
export const fixture: RulesFixture = calendarFixture({
  year: 2018,
  source: {
    title: '2018 Election Calendar',
    url: 'https://scvotes.gov/wp-content/uploads/2022/07/2018-Election-Calendar-2018-10-26.pdf',
    retrievedOn: '2026-12-09',
    sha256: '09c81dcfbb954da7cbd675b29eef3ca544fe60716c552045d3ee9695a97949b8',
  },
  dates: {
    primary: '2018-06-12',
    runoff: '2018-06-26',
    general: '2018-11-06',
    opensOn: '2018-03-16',
    closesOn: '2018-03-30',
    petitionDue: '2018-07-16',
  },
  quotes: {
    contests:
      'June 12 Statewide Primaries. Polls open 7:00 a.m. until 7:00 p.m. June 26 Primary Runoffs. Polls open 7:00 a.m. until 7:00 p.m. November 6 General Election Day. Polls open 7:00 a.m. until 7:00 p.m.',
    filing:
      'March 16 12:00 noon Filing opens for candidates seeking political party nominations for: Governor Secretary of State State Treasurer Attorney General Comptroller General State Superintendent of Education Commissioner of Agriculture U.S. House of Representatives State House of Representatives March 30 12:00 noon Candidate filing closes',
    petition:
      'July 16 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot',
  },
  governorYear: true,
  up: [GOVERNOR, SECRETARY_OF_STATE, TREASURER, ATTORNEY_GENERAL, COMPTROLLER_GENERAL, COMMISSIONER_OF_AGRICULTURE, US_REPRESENTATIVE, REPRESENTATIVE],
  notUp: [SENATOR],
});
