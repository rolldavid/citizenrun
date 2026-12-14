// The county offices' 2022-11-08 general election, as the Secretary of State's 2022 calendar
// publishes the certificate of nomination period of nonaffiliated and minor-party candidates (ORS
// 249.722), the nominee's last day to withdraw (ORS 249.180) and, for a sheriff
// nominated without a primary (ORS 249.091), the declaration deadline before the primary.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { COMMISSION, COURT_COMMISSIONERS, SHERIFF } from './offices.ts';

const QUOTE =
  'June 1, 2022 First day for nonaffiliated and minor political party candidates to file certificates of nomination for general election. 249.722 15 General … August 30, 2022 Last day for nonaffiliated or minor political party candidate to file certificate of nomination. 249.722 -70 General … September 2, 2022 Last day for candidate, other than district candidate, to withdraw. 249.180 -67 General';
const DECLARATION =
  'March 8, 2022 Last day for major party or nonpartisan candidate to file declaration of candidacy or nominating petition. 249.037 -70 Primary … March 11, 2022 Last day for candidate, other than district candidate, to withdraw. 249.170 -67 Primary';

export const fixture: RulesFixture = {
  state: 'OR',
  source: CALENDAR_2022,
  contests: [],
  cases: [
    ...[COMMISSION, COURT_COMMISSIONERS].map((office) => ({
      id: `or-2022-general-${office.templateKey}`,
      office,
      contest: { date: '2022-11-08', kind: 'general', party: null } as const,
      expect: [
        {
          track: 'independent',
          opensOn: '2022-06-01',
          closesOn: '2022-08-30',
          withdrawalDeadline: '2022-09-02',
        },
      ] as const,
      quote: QUOTE,
    })),
    {
      id: 'or-2022-general-sheriff',
      office: SHERIFF,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', closesOn: '2022-03-08', withdrawalDeadline: '2022-03-11' },
      ],
      quote: DECLARATION,
    },
  ],
};
