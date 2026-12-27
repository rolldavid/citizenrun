// The Division of Elections' 2027 General Election Timeline: the primary day (the direct-nomination
// deadline falls on it), the general election, and the direct-nomination petition deadline.
import type { RulesFixture } from '../../../types.ts';
import { generalFixtureParts } from './offices.ts';

const parts = generalFixtureParts(
  2027,
  { primary: '2027-06-08', general: '2027-11-02', nonpartisanDue: '2027-08-19' },
  {
    contests:
      'June 8 – by 4:00 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9 ... November 2 – from 6:00 a.m. to 8:00 p.m. General Election (Tuesday after first Monday in November from 6:00 a.m. to 8:00 p.m.)',
    petitions:
      'June 8 – by 4:00 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9',
    nonpartisanPetitions:
      'August 19 Nomination Petition Filing Deadline for Municipal Non-Partisan Candidates to be voted for at the General Election (on or before 75th day prior to election) N.J.S.A. 40:45-8',
  },
);

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections: 2027 General Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2027-chron-general-election.pdf',
    retrievedOn: '2026-12-09',
    sha256: '12b01431e9d41739c8fffba6495c261ade35ba262bc1f760e9fa8bff65c10574',
  },
  contests: parts.contests,
  cases: parts.cases,
};
