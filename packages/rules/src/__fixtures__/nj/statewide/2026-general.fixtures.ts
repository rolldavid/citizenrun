// The 2026 November general election of the U.S. Senate and House: the contests and the independent petitions
// of direct nomination, as the Division of Elections' 2026 general election timeline states them
// (PIPE-rules-fixtures). The independent petition is due on the primary's day, which the timeline
// names, so this fixture holds the year's contests.
import type { RulesFixture } from '../../../types.ts';
import { US_HOUSE, US_SENATE, contestsOf, generalCase } from './offices.ts';

const PRIMARY = '2026-06-02';
const GENERAL = '2026-11-03';
const DECLINE = '2026-08-14';
const DAYS =
  'June 2 by 4:00 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9 … November 3 from 6:00 a.m. to 8:00 p.m. General Election (Tuesday after first Monday in November from 6:00 a.m. to 8:00 p.m.) N.J.S.A. 19:2-3; N.J.S.A. 19:15-2';
const QUOTE =
  'June 2 by 4:00 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9 … August 14 Deadline for Independent Candidates to Decline Nomination for General Election (81 days before election) N.J.S.A. 19:13-16 … November 3 from 6:00 a.m. to 8:00 p.m. General Election (Tuesday after first Monday in November from 6:00 a.m. to 8:00 p.m.) N.J.S.A. 19:2-3; N.J.S.A. 19:15-2';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections, 2026 General Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2026-chron-general-election-0109.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'b63ccdd0513d42129da33a8c1c0cddfe4563c85dd820c81cc1579edfa4404a60',
  },
  contests: [
    contestsOf('nj-statewide-2026-us-senate-contests', US_SENATE, PRIMARY, GENERAL, DAYS),
    contestsOf('nj-statewide-2026-us-house-contests', US_HOUSE, PRIMARY, GENERAL, DAYS),
  ],
  cases: [
    generalCase('nj-statewide-2026-general-us-senate', US_SENATE, GENERAL, PRIMARY, DECLINE, QUOTE),
    generalCase('nj-statewide-2026-general-us-house', US_HOUSE, GENERAL, PRIMARY, DECLINE, QUOTE),
  ],
};
