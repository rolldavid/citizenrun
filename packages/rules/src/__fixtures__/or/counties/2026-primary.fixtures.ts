// The county offices' 2026-05-19 primary, as the Secretary of State's 2026 calendar publishes the
// last day to file a declaration of candidacy or nominating petition (ORS 249.037) and the last day
// to withdraw (ORS 249.170), with the elected incumbent's earlier deadline (ORS 260.034). No date of the year moved.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, nonpartisanYear, partisanYear } from './calendars.ts';
import { ASSESSOR, COMMISSION, COURT_COMMISSIONERS, DA_MARION } from './offices.ts';

const QUOTE =
  'March 3, 2026 Last day for major party or nonpartisan elected incumbent candidate seeking re-election to the same office, to file declaration of candidacy or nominating petition. … March 10, 2026 Last day for major party or nonpartisan candidate, other than elected incumbent seeking re-election to the same office, to file declaration of candidacy or nominating petition. 249.037 -70 Primary … March 13, 2026 Last day for candidate, other than district candidate, to withdraw. 249.170 -67 Primary';
const ELECTION_DAYS =
  'May 19, 2026 Election Day. County Clerk’s office open 7 am - 8 pm. … November 3, 2026 Election Day. County Clerk’s office open 7 am - 8 pm.';

export const fixture: RulesFixture = {
  state: 'OR',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'or-2026-contests-board-of-commissioners',
      office: COMMISSION,
      year: 2026,
      expect: partisanYear('2026-05-19', '2026-11-03'),
      quote: ELECTION_DAYS,
    },
    {
      id: 'or-2026-contests-district-attorney',
      office: DA_MARION,
      year: 2026,
      expect: nonpartisanYear('2026-05-19', '2026-11-03'),
      quote: ELECTION_DAYS,
    },
  ],
  cases: [
    ...[COMMISSION, COURT_COMMISSIONERS].map((office) => ({
      id: `or-2026-primary-${office.templateKey}`,
      office,
      contest: { date: '2026-05-19', kind: 'primary', party: 'republican' } as const,
      expect: [
        { track: 'party_primary', closesOn: '2026-03-10', withdrawalDeadline: '2026-03-13' },
      { track: 'incumbent', closesOn: '2026-03-03' },
      ] as const,
      quote: QUOTE,
    })),
    ...[DA_MARION, ASSESSOR].map((office) => ({
      id: `or-2026-primary-${office.templateKey}`,
      office,
      contest: { date: '2026-05-19', kind: 'primary', party: null } as const,
      expect: [
        { track: 'nonpartisan', closesOn: '2026-03-10', withdrawalDeadline: '2026-03-13' },
      { track: 'incumbent', closesOn: '2026-03-03' },
      ] as const,
      quote: QUOTE,
    })),
  ],
};
