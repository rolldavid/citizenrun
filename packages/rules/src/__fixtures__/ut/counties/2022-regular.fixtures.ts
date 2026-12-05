// The county offices' 2022 regular elections (primary June 28, general November 8), as the
// Lieutenant Governor's 2022 Candidate Manual publishes the declaration periods (PIPE-rules-fixtures).
// Laws 2022, S.B. 170 fixed the qualified political parties' period on February 28 to March 4, 2022,
// and the unaffiliated candidates filed in the same period.
import type { RulesFixture } from '../../../types.ts';
import { MANUAL_2022 } from './calendars.ts';
import { PIUTE_COUNTY_CLERK } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'UT',
  source: MANUAL_2022,
  contests: [],
  cases: [
    {
      id: 'ut-2022-primary-county-clerk',
      office: PIUTE_COUNTY_CLERK,
      contest: { date: '2022-06-28', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-02-28',
          closesOn: '2022-03-04',
          closesTime: '17:00',
        },
      ],
      quote: '2. Declare candidacy between February 28, 2022 and 5:00 p.m. on March 4, 2022 (pages 8-10).',
    },
    {
      id: 'ut-2022-general-county-clerk',
      office: PIUTE_COUNTY_CLERK,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2022-02-28',
          closesOn: '2022-03-04',
          closesTime: '17:00',
        },
      ],
      quote: 'candidacy between February 28, 2022 and 5:00 p.m. on March 4, 2022*. Late submission',
    },
  ],
};
