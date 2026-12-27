// The Division of Elections' 2025 General Election Timeline: the primary day (the direct-nomination
// deadline falls on it), the general election, and the direct-nomination petition deadline.
import type { RulesFixture } from '../../../types.ts';
import { generalFixtureParts } from './offices.ts';

const parts = generalFixtureParts(
  2025,
  { primary: '2025-06-10', general: '2025-11-04', nonpartisanDue: '2025-08-21' },
  {
    contests:
      'June 10 by 4:00 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9 ... November 4 from 6:00 a.m. to 8:00 p.m. General Election (Tuesday after first Monday in November from 6:00 a.m. to 8:00 p.m.)',
    petitions:
      'June 10 by 4:00 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9',
    nonpartisanPetitions:
      'August 21 Nomination Petition Filing Deadline for Municipal Non-Partisan Candidates to be voted at the November General Election (on or before 75th day prior to election) N.J.S.A. 40:45-8',
  },
);

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections: 2025 General Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2025-chron-general-election-0821.pdf',
    retrievedOn: '2026-12-09',
    sha256: '5509ddcd5e8f67df35268d5fb3e30ff9ef181add7da4e316f224e8729f98197f',
  },
  contests: parts.contests,
  cases: parts.cases,
};
