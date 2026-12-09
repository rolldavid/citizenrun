// The 2025 November general election of the Governor, the Lieutenant Governor and the General Assembly: the contests and the independent petitions
// of direct nomination, as the Division of Elections' 2025 general election timeline states them
// (PIPE-rules-fixtures). The independent petition is due on the primary's day, which the timeline
// names, so this fixture holds the year's contests.
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, LIEUTENANT_GOVERNOR, STATE_HOUSE, contestsOf, generalCase, generalOnly } from './offices.ts';

const PRIMARY = '2025-06-10';
const GENERAL = '2025-11-04';
const DECLINE = '2025-08-15';
const DAYS =
  'June 10 by 4:00 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9 … November 4 from 6:00 a.m. to 8:00 p.m. General Election (Tuesday after first Monday in November from 6:00 a.m. to 8:00 p.m.) N.J.S.A. 19:2-3, N.J.S.A. 19:15-2';
const QUOTE =
  'June 10 by 4:00 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9 … August 15 Deadline for Independent Candidates to Decline Nomination for General Election (81 days before election) N.J.S.A. 19:13-16 … November 4 from 6:00 a.m. to 8:00 p.m. General Election (Tuesday after first Monday in November from 6:00 a.m. to 8:00 p.m.) N.J.S.A. 19:2-3, N.J.S.A. 19:15-2';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections, 2025 General Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2025-chron-general-election-0821.pdf',
    retrievedOn: '2026-12-08',
    sha256: '5509ddcd5e8f67df35268d5fb3e30ff9ef181add7da4e316f224e8729f98197f',
  },
  contests: [
    contestsOf('nj-statewide-2025-governor-contests', GOVERNOR, PRIMARY, GENERAL, DAYS),
    contestsOf('nj-statewide-2025-state-house-contests', STATE_HOUSE, PRIMARY, GENERAL, DAYS),
    generalOnly('nj-statewide-2025-lieutenant-governor-contests', LIEUTENANT_GOVERNOR, GENERAL, DAYS),
  ],
  cases: [
    generalCase('nj-statewide-2025-general-governor', GOVERNOR, GENERAL, PRIMARY, DECLINE, QUOTE),
    generalCase('nj-statewide-2025-general-state-house', STATE_HOUSE, GENERAL, PRIMARY, DECLINE, QUOTE),
  ],
};
