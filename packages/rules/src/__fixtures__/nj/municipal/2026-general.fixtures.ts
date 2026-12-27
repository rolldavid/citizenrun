// The Division of Elections' 2026 General Election Timeline: the primary day (the direct-nomination
// deadline falls on it), the general election, and the direct-nomination petition deadline.
import type { RulesFixture } from '../../../types.ts';
import { generalFixtureParts } from './offices.ts';

const parts = generalFixtureParts(
  2026,
  { primary: '2026-06-02', general: '2026-11-03', nonpartisanDue: '2026-08-20' },
  {
    contests:
      'June 2 by 4:00 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9 ... November 3 from 6:00 a.m. to 8:00 p.m. General Election (Tuesday after first Monday in November from 6:00 a.m. to 8:00 p.m.)',
    petitions:
      'June 2 by 4:00 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9',
    nonpartisanPetitions:
      'August 20 Nomination Petition Filing Deadline for Municipal Non-Partisan Candidates to be voted for at the General Election (on or before 75th day prior to election) N.J.S.A. 40:45-8',
  },
);

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections: 2026 General Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2026-chron-general-election-0109.pdf',
    retrievedOn: '2026-12-09',
    sha256: 'b63ccdd0513d42129da33a8c1c0cddfe4563c85dd820c81cc1579edfa4404a60',
  },
  contests: parts.contests,
  cases: parts.cases,
};
