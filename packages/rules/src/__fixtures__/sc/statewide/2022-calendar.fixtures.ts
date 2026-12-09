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

// The State Election Commission's 2022 election calendar, as its general election calendars page
// lists it.
export const fixture: RulesFixture = calendarFixture({
  year: 2022,
  source: {
    title: '2022 Election Calendar',
    url: 'https://scvotes.gov/wp-content/uploads/2022/10/2022-Election-Calendar-scVOTES-2022-10-21.pdf',
    retrievedOn: '2026-12-09',
    sha256: '793d54f58ca8667b4bbe7820bbebe442b397774d2a79b9c67736a551551d3ec7',
  },
  dates: {
    primary: '2022-06-14',
    runoff: '2022-06-28',
    general: '2022-11-08',
    opensOn: '2022-03-16',
    closesOn: '2022-03-30',
    petitionDue: '2022-07-15',
  },
  quotes: {
    contests:
      'June 14 Statewide Primaries. Polls open 7:00 a.m. until 7:00 p.m. June 28 Primary Runoffs. Polls open 7:00 a.m. until 7:00 p.m. November 8 General Election Day. Polls open 7:00 a.m. until 7:00 p.m.',
    filing:
      'March 16 12:00 noon Filing opens for candidates seeking political party nominations for: • Governor • Secretary of State • State Treasurer • Attorney General • Comptroller General • State Superintendent of Education • Commissioner of Agriculture • U.S. Senate • U.S. House of Representatives • State House of Representatives March 30 12:00 noon Candidate filing closes.',
    petition:
      'July 15 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot.',
  },
  governorYear: true,
  up: [GOVERNOR, SECRETARY_OF_STATE, TREASURER, ATTORNEY_GENERAL, COMPTROLLER_GENERAL, COMMISSIONER_OF_AGRICULTURE, US_SENATOR, US_REPRESENTATIVE, REPRESENTATIVE],
  notUp: [SENATOR],
});
