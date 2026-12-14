// The county offices' 2026-11-03 general election, as the Secretary of State's 2026 calendar
// publishes the certificate of nomination period of nonaffiliated and minor-party candidates (ORS
// 249.722), the nominee's last day to withdraw (ORS 249.180), the elected incumbent's earlier deadline (ORS 260.034) and, for a sheriff
// nominated without a primary (ORS 249.091), the declaration deadline before the primary.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { COMMISSION, COURT_COMMISSIONERS, SHERIFF } from './offices.ts';

const QUOTE =
  'June 3, 2026 First day for nonaffiliated and minor political party candidates to file certificates of nomination for general election. 249.722 15 General … August 18, 2026 Last day for nonaffiliated or minor political party elected incumbent candidate to file certificate of nomination. … August 25, 2026 Last day for nonaffiliated or minor political party candidate, other than elected incumbent seeking re-election to the same office, to file certificate of nomination. 249.722 -70 General … August 28, 2026 Last day for candidate, other than district candidate, to withdraw. 249.180 -67 General';
const DECLARATION =
  'March 3, 2026 Last day for major party or nonpartisan elected incumbent candidate seeking re-election to the same office, to file declaration of candidacy or nominating petition. … March 10, 2026 Last day for major party or nonpartisan candidate, other than elected incumbent seeking re-election to the same office, to file declaration of candidacy or nominating petition. 249.037 -70 Primary … March 13, 2026 Last day for candidate, other than district candidate, to withdraw. 249.170 -67 Primary';

export const fixture: RulesFixture = {
  state: 'OR',
  source: CALENDAR_2026,
  contests: [],
  cases: [
    ...[COMMISSION, COURT_COMMISSIONERS].map((office) => ({
      id: `or-2026-general-${office.templateKey}`,
      office,
      contest: { date: '2026-11-03', kind: 'general', party: null } as const,
      expect: [
        {
          track: 'independent',
          opensOn: '2026-06-03',
          closesOn: '2026-08-25',
          withdrawalDeadline: '2026-08-28',
        },
      { track: 'incumbent', closesOn: '2026-08-18' },
      ] as const,
      quote: QUOTE,
    })),
    {
      id: 'or-2026-general-sheriff',
      office: SHERIFF,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', closesOn: '2026-03-10', withdrawalDeadline: '2026-03-13' },
      { track: 'incumbent', closesOn: '2026-03-03' },
      ],
      quote: DECLARATION,
    },
  ],
};
