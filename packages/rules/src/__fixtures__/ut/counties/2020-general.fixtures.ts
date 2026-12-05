// The county offices' November 3, 2020 regular general election, as the Lieutenant Governor's 2020
// Candidate Manual publishes the unaffiliated candidates' period and the write-in deadline
// (PIPE-rules-fixtures). The county treasurer was elected in 2020.
import type { RulesFixture } from '../../../types.ts';
import { MANUAL_2020 } from './calendars.ts';
import { PIUTE_COUNTY_TREASURER } from './offices.ts';

const GENERAL = { date: '2020-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'UT',
  source: MANUAL_2020,
  contests: [],
  cases: [
    {
      id: 'ut-2020-general-county-treasurer-unaffiliated',
      office: PIUTE_COUNTY_TREASURER,
      contest: GENERAL,
      expect: [{ track: 'independent', opensOn: '2020-03-13', closesOn: '2020-03-19' }],
      quote:
        '4. Submit the verified signatures and declare candidacy between March 13, 2020 and 5:00 p.m. on March 19, 2020 (pages 21-22).',
    },
    {
      // August 30, 2020, the 65th day before the general election, was a Sunday.
      id: 'ut-2020-general-county-treasurer-write-in',
      office: PIUTE_COUNTY_TREASURER,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2020-08-31', closesTime: '17:00' }],
      quote: 'The deadline to declare write-in candidacy is 5:00 p.m. on August 31, 2020*.',
    },
  ],
};
