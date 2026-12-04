// The county offices' November 5, 2024 general election, as the Secretary of State's 2024 election
// calendar publishes the independent candidates' petition deadline (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { TREASURER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'SD',
  source: CALENDAR_2024,
  contests: [],
  cases: [
    {
      id: 'sd-2024-general-county-treasurer',
      office: TREASURER,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionOpens: '2024-01-01',
          closesOn: '2024-04-30',
          petitionDue: '2024-04-30',
        },
      ],
      quote:
        'January 1, 2024 Earliest day for June primary or independent candidates to circulate nominating petitions. (SDCL 12-6-8) … April 30 Last day for independent candidates to file nominating petitions with the Secretary of State or county auditor for all non-judicial offices. Registered mail postmarked by the deadline will be considered filed on time. (SDCL 12-7-1) (Last Tuesday in April)',
    },
  ],
};
