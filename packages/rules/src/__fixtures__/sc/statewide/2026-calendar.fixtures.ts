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

// The State Election Commission's 2026 election calendar, as its general election calendars page
// lists it.
export const fixture: RulesFixture = calendarFixture({
  year: 2026,
  source: {
    title: '2026 Election Calendar (scVOTES)',
    url: 'https://scvotes.gov/wp-content/uploads/2026/11/2026-11-4-Election-Calendar-Draft-scVOTES_.pdf',
    retrievedOn: '2026-12-09',
    sha256: '6ae36bc7c1d02f4c0e9ec9dacf8c32d546204930b6a5119117adb6ddca3b4955',
  },
  dates: {
    primary: '2026-06-09',
    runoff: '2026-06-23',
    general: '2026-11-03',
    opensOn: '2026-03-16',
    closesOn: '2026-03-30',
    petitionDue: '2026-07-15',
  },
  quotes: {
    contests:
      'June 9 Statewide Primaries. Polls open 7:00 a.m. until 7:00 p.m. June 23 Primary Runoffs. Polls open 7:00 a.m. until 7:00 p.m. November 3 General Election Day. Polls open 7:00 a.m. until 7:00 p.m.',
    filing:
      'March 16 12:00 noon Filing opens for candidates seeking political party nominations for: • Governor • Secretary of State • State Treasurer • Attorney General • Comptroller General • State Superintendent of Education • Commissioner of Agriculture • U.S. Senate • U.S. House of Representatives • State House of Representatives March 30 12:00 noon Candidate filing closes.',
    petition:
      'July 15 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot.',
  },
  governorYear: true,
  up: [GOVERNOR, SECRETARY_OF_STATE, TREASURER, ATTORNEY_GENERAL, COMPTROLLER_GENERAL, COMMISSIONER_OF_AGRICULTURE, US_SENATOR, US_REPRESENTATIVE, REPRESENTATIVE],
  notUp: [SENATOR],
});
