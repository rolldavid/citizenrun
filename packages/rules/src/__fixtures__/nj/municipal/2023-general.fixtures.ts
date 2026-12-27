// The Division of Elections' 2023 General Election Timeline: the primary day (the direct-nomination
// deadline falls on it), the general election, and the direct-nomination petition deadline.
import type { RulesFixture } from '../../../types.ts';
import { generalFixtureParts } from './offices.ts';

const parts = generalFixtureParts(
  2023,
  { primary: '2023-06-06', general: '2023-11-07', nonpartisanDue: '2023-08-24' },
  {
    contests:
      'June 6 – 4 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9 ... November 7 General Election (Tuesday after first Monday in November)',
    petitions:
      'June 6 – 4 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9',
    nonpartisanPetitions:
      'August 24 Nomination Petition Filing Deadline for Municipal Non-Partisan Candidates to be voted at the November General Election (on or before 75th day prior to election) N.J.S.A. 40:45-8',
  },
);

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections: 2023 General Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2023-chron-general-election.pdf',
    retrievedOn: '2026-12-09',
    sha256: '8feb97f059b3129cf8cb6119381d5a490c00558060dc4878d61ea961260530c0',
  },
  contests: parts.contests,
  cases: parts.cases,
};
