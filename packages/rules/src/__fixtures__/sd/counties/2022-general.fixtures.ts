// The county offices' November 8, 2022 general election, as the Secretary of State's 2022 election
// calendar publishes the independent candidates' petition deadline (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { SHERIFF } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'SD',
  source: CALENDAR_2022,
  contests: [],
  cases: [
    {
      id: 'sd-2022-general-sheriff',
      office: SHERIFF,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionOpens: '2022-01-01',
          closesOn: '2022-04-26',
          petitionDue: '2022-04-26',
        },
      ],
      quote:
        'January 1, 2022 Earliest day for June primary or independent candidates to circulate nominating petitions. (SDCL 12-6-8) … April 26 Last day for independent candidates to file nominating petitions with the Secretary of State or county auditor for all non-judicial offices. Registered mail postmarked by the deadline accepted. (SDCL 12-7-1) (Last Tuesday in April)',
    },
  ],
};
