// The county offices' November 5, 2024 regular general election, as the Lieutenant Governor's 2024
// Candidate Manual publishes the unaffiliated candidates' period and the write-in deadline
// (PIPE-rules-fixtures). The county treasurer was elected in 2024.
import type { RulesFixture } from '../../../types.ts';
import { MANUAL_2024 } from './calendars.ts';
import { PIUTE_COUNTY_TREASURER } from './offices.ts';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'UT',
  source: MANUAL_2024,
  contests: [],
  cases: [
    {
      // June 15, 2024 was a Saturday and June 17 Utah's Juneteenth holiday (63G-1-301).
      id: 'ut-2024-general-county-treasurer-unaffiliated',
      office: PIUTE_COUNTY_TREASURER,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2024-01-02',
          closesOn: '2024-06-18',
          closesTime: '17:00',
        },
      ],
      quote:
        'candidacy with the appropriate filing officer between January 2, 2024 and 5:00 p.m. on June 18, 2024*.',
    },
    {
      // September 1, 2024, the 65th day before the general election, was a Sunday and September 2
      // Labor Day.
      id: 'ut-2024-general-county-treasurer-write-in',
      office: PIUTE_COUNTY_TREASURER,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2024-09-03', closesTime: '17:00' }],
      quote:
        'The deadline to declare write-in candidacy is 5:00 p.m. on September 3, 2024. Late declarations cannot be accepted.',
    },
  ],
};
