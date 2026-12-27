// The Division of Elections' 2024 General Election Timeline: the primary day (the direct-nomination
// deadline falls on it), the general election, and the direct-nomination petition deadline.
import type { RulesFixture } from '../../../types.ts';
import { generalFixtureParts } from './offices.ts';

const parts = generalFixtureParts(
  2024,
  { primary: '2024-06-04', general: '2024-11-05', nonpartisanDue: '2024-08-22' },
  {
    contests:
      'June 4 – 4 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9 ... November 5 General Election (Tuesday after first Monday in November)',
    petitions:
      'June 4 – 4 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9',
    nonpartisanPetitions:
      'August 22 Nomination Petition Filing Deadline for Municipal Non-Partisan Candidates to be voted at the November General Election (on or before 75th day prior to election) N.J.S.A. 40:45-8',
  },
);

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections: 2024 General Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2024-chron-general-election.pdf',
    retrievedOn: '2026-12-09',
    sha256: 'fa5057ff0dfd2adb95b23274f55228d6f1a1a6a740a578b9d0930046abb0087e',
  },
  contests: parts.contests,
  cases: parts.cases,
};
