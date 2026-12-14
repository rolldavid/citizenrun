// The county offices' 2024-05-21 primary, as the Secretary of State's 2024 calendar publishes the
// last day to file a declaration of candidacy or nominating petition (ORS 249.037) and the last day
// to withdraw (ORS 249.170). No date of the year moved.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, nonpartisanYear, partisanYear } from './calendars.ts';
import { ASSESSOR, COMMISSION, COURT_COMMISSIONERS, DA_HARNEY } from './offices.ts';

const QUOTE =
  'March 12, 2024 Last day for major party or nonpartisan candidate to file declaration of candidacy or nominating petition. 249.037 -70 Primary … March 15, 2024 Last day for candidate, other than district candidate, to withdraw. 249.170 -67 Primary';
const ELECTION_DAYS =
  'May 21, 2024 Election Day. County Clerk’s office open 7 am - 8 pm. … November 5, 2024 Election Day. County Clerk’s office open 7 am - 8 pm.';

export const fixture: RulesFixture = {
  state: 'OR',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'or-2024-contests-board-of-commissioners',
      office: COMMISSION,
      year: 2024,
      expect: partisanYear('2024-05-21', '2024-11-05'),
      quote: ELECTION_DAYS,
    },
    {
      id: 'or-2024-contests-district-attorney',
      office: DA_HARNEY,
      year: 2024,
      expect: nonpartisanYear('2024-05-21', '2024-11-05'),
      quote: ELECTION_DAYS,
    },
  ],
  cases: [
    ...[COMMISSION, COURT_COMMISSIONERS].map((office) => ({
      id: `or-2024-primary-${office.templateKey}`,
      office,
      contest: { date: '2024-05-21', kind: 'primary', party: 'republican' } as const,
      expect: [
        { track: 'party_primary', closesOn: '2024-03-12', withdrawalDeadline: '2024-03-15' },
      ] as const,
      quote: QUOTE,
    })),
    ...[DA_HARNEY, ASSESSOR].map((office) => ({
      id: `or-2024-primary-${office.templateKey}`,
      office,
      contest: { date: '2024-05-21', kind: 'primary', party: null } as const,
      expect: [
        { track: 'nonpartisan', closesOn: '2024-03-12', withdrawalDeadline: '2024-03-15' },
      ] as const,
      quote: QUOTE,
    })),
  ],
};
