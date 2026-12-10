// The 2024 primary is the presidential primary, not a gubernatorial one, so it elects no executive
// committee (Ala. Code § 17-13-45): the Secretary of State's 2024 administrative calendar.
import type { RulesFixture } from '../../../types.ts';
import { MADISON_STATE_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'AL',
  source: {
    title: 'Alabama Secretary of State, Administrative Calendar, 2024 Statewide Election',
    url: 'https://www.sos.alabama.gov/sites/default/files/election-2024/2024AdminCalendar.pdf',
    retrievedOn: '2026-12-10',
    sha256: '10cf706ccc57ca4abdcce618610d2f8be9533b738428d3e65764fe8d30e70dad',
  },
  contests: [
    {
      id: 'al-2024-no-executive-committee',
      office: MADISON_STATE_MEMBER,
      year: 2024,
      expect: [],
      quote:
        'Presidential Preference Primary Election - March 5, 2024 Alabama Statewide Primary Election - March 5, 2024',
    },
  ],
  cases: [],
};
