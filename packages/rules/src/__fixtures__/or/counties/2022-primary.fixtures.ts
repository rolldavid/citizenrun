// The county offices' 2022-05-17 primary, as the Secretary of State's 2022 calendar publishes the
// last day to file a declaration of candidacy or nominating petition (ORS 249.037) and the last day
// to withdraw (ORS 249.170). No date of the year moved.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022, nonpartisanYear, partisanYear } from './calendars.ts';
import { ASSESSOR, COMMISSION, COURT_COMMISSIONERS, DA_MARION } from './offices.ts';

const QUOTE =
  'March 8, 2022 Last day for major party or nonpartisan candidate to file declaration of candidacy or nominating petition. 249.037 -70 Primary … March 11, 2022 Last day for candidate, other than district candidate, to withdraw. 249.170 -67 Primary';
const ELECTION_DAYS =
  'May 17, 2022 County Clerk’s office open 7 am - 8 pm. … November 8, 2022 County Clerk’s office open 7 am - 8 pm.';

export const fixture: RulesFixture = {
  state: 'OR',
  source: CALENDAR_2022,
  contests: [
    {
      id: 'or-2022-contests-board-of-commissioners',
      office: COMMISSION,
      year: 2022,
      expect: partisanYear('2022-05-17', '2022-11-08'),
      quote: ELECTION_DAYS,
    },
    {
      id: 'or-2022-contests-district-attorney',
      office: DA_MARION,
      year: 2022,
      expect: nonpartisanYear('2022-05-17', '2022-11-08'),
      quote: ELECTION_DAYS,
    },
  ],
  cases: [
    ...[COMMISSION, COURT_COMMISSIONERS].map((office) => ({
      id: `or-2022-primary-${office.templateKey}`,
      office,
      contest: { date: '2022-05-17', kind: 'primary', party: 'republican' } as const,
      expect: [
        { track: 'party_primary', closesOn: '2022-03-08', withdrawalDeadline: '2022-03-11' },
      ] as const,
      quote: QUOTE,
    })),
    ...[DA_MARION, ASSESSOR].map((office) => ({
      id: `or-2022-primary-${office.templateKey}`,
      office,
      contest: { date: '2022-05-17', kind: 'primary', party: null } as const,
      expect: [
        { track: 'nonpartisan', closesOn: '2022-03-08', withdrawalDeadline: '2022-03-11' },
      ] as const,
      quote: QUOTE,
    })),
  ],
};
