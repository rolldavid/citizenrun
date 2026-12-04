// The county offices' June 25, 2024 regular primary, as the Lieutenant Governor's 2024 Utah Election
// Calendar (candidate version) publishes the declaration period (PIPE-rules-fixtures). The county
// treasurer was elected in 2024.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { PIUTE_COUNTY_TREASURER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'UT',
  source: CALENDAR_2024,
  contests: [],
  cases: [
    {
      id: 'ut-2024-primary-county-treasurer',
      office: PIUTE_COUNTY_TREASURER,
      contest: { date: '2024-06-25', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-01-02',
          closesOn: '2024-01-08',
          closesTime: '17:00',
        },
      ],
      quote: '(8:00 AM on January 2 - 5:00 PM on January 8)',
    },
  ],
};
