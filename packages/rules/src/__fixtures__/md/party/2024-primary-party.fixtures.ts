// The May 14, 2024 presidential primary, from the State Board of Elections' 2024 calendar: the
// central committees are elected at the gubernatorial primary, so they have no contest in 2024 (the
// State Board's 2024 primary candidate list names national convention delegates and no central
// committee).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, CENTRAL_COMMITTEE_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MD',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'md-2024-central-committee-contests',
      office: CENTRAL_COMMITTEE_MEMBER,
      year: 2024,
      expect: [],
      quote:
        '2024 Presidential Election Calendar Maryland State Board of Elections … Tuesday, May 14, 2024 7 am to 8 pm Primary Election Presidential Primary Election Day.',
    },
  ],
  cases: [],
};
