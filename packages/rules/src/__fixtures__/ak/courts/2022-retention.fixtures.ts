// The 2022 judicial retention dates as the Division of Elections printed them in its 2022 State
// Senate and House candidate packet, "2022 Important Dates" (PIPE-rules-fixtures): the declaration
// for retention due Monday, August 1; the last day to withdraw from the general election ballot,
// Monday, September 5; the general election, Tuesday, November 8.
import type { RulesFixture } from '../../../types.ts';
import { declarationCases, retentionContests } from './offices.ts';

const DATES = {
  year: 2022,
  general: '2022-11-08',
  closes: '2022-08-01',
  withdrawal: '2022-09-05',
} as const;

export const fixture: RulesFixture = {
  state: 'AK',
  source: {
    title:
      'Alaska Division of Elections, Filing for Office: State Senate and State House Candidate Packet, 2022 (B05PS)',
    url: 'https://www.elections.alaska.gov/doc/forms/Updated/B05PS.pdf',
    retrievedOn: '2026-12-15',
    sha256: '9c58eec8ee1444242e8f2f156ba4afa9f679ff8134715cc63eb1d53706727575',
  },
  contests: retentionContests(DATES, 'Tues., 11/08/22 GENERAL ELECTION DAY. AS 15.15.020'),
  cases: declarationCases(
    DATES,
    'Mon., 08/01/22 Filing deadline for judges seeking retention. | Mon., 09/05/22 Last day for candidates to withdraw their names from the General',
  ),
};
