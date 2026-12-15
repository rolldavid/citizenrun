// The county offices' 2024-11-05 general election, as the Secretary of State's 2024 calendar
// publishes the certificate of nomination period of nonaffiliated and minor-party candidates (ORS
// 249.722), the nominee's last day to withdraw (ORS 249.180) and, for a sheriff
// nominated without a primary (ORS 249.091), the declaration deadline before the primary.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { COMMISSION, COURT_COMMISSIONERS, SHERIFF } from './offices.ts';

const QUOTE =
  'June 5, 2024 First day for nonaffiliated and minor political party candidates to file certificates of nomination for general election. 249.722 15 General … August 27, 2024 Last day for nonaffiliated or minor political party candidate to file certificate of nomination. 249.722 -70 General … August 30, 2024 Last day for candidate, other than district candidate, to withdraw. 249.180 -67 General';
const DECLARATION =
  'March 12, 2024 Last day for major party or nonpartisan candidate to file declaration of candidacy or nominating petition. 249.037 -70 Primary … March 15, 2024 Last day for candidate, other than district candidate, to withdraw. 249.170 -67 Primary';

export const fixture: RulesFixture = {
  state: 'OR',
  source: CALENDAR_2024,
  contests: [],
  cases: [
    ...[COMMISSION, COURT_COMMISSIONERS].map((office) => ({
      id: `or-2024-general-${office.templateKey}`,
      office,
      contest: { date: '2024-11-05', kind: 'general', party: null } as const,
      expect: [
        {
          track: 'independent',
          opensOn: '2024-06-05',
          closesOn: '2024-08-27',
          withdrawalDeadline: '2024-08-30',
        },
      ] as const,
      quote: QUOTE,
    })),
    {
      id: 'or-2024-general-sheriff',
      office: SHERIFF,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', closesOn: '2024-03-12', withdrawalDeadline: '2024-03-15' },
      ],
      quote: DECLARATION,
    },
  ],
};
