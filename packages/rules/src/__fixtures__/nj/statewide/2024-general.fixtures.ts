// The 2024 November general election of the U.S. Senate and House: the contests and the independent petitions
// of direct nomination, as the Division of Elections' 2024 general election timeline states them
// (PIPE-rules-fixtures). The independent petition is due on the primary's day, which the timeline
// names, so this fixture holds the year's contests.
import type { RulesFixture } from '../../../types.ts';
import { US_HOUSE, US_SENATE, contestsOf, generalCase } from './offices.ts';

const PRIMARY = '2024-06-04';
const GENERAL = '2024-11-05';
const DECLINE = '2024-08-16';
const DAYS =
  'June 4 – 4 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9 … November 5 General Election (Tuesday after first Monday in November) N.J.S.A. 19:2-3, N.J.S.A. 19:15-2';
const QUOTE =
  'June 4 – 4 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9 … August 16 Deadline for Independent Candidates to Decline Nomination for General Election (81 days before election) N.J.S.A. 19:13-16 … November 5 General Election (Tuesday after first Monday in November) N.J.S.A. 19:2-3, N.J.S.A. 19:15-2';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections, 2024 General Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2024-chron-general-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'fa5057ff0dfd2adb95b23274f55228d6f1a1a6a740a578b9d0930046abb0087e',
  },
  contests: [
    contestsOf('nj-statewide-2024-us-senate-contests', US_SENATE, PRIMARY, GENERAL, DAYS),
    contestsOf('nj-statewide-2024-us-house-contests', US_HOUSE, PRIMARY, GENERAL, DAYS),
  ],
  cases: [
    generalCase('nj-statewide-2024-general-us-senate', US_SENATE, GENERAL, PRIMARY, DECLINE, QUOTE),
    generalCase('nj-statewide-2024-general-us-house', US_HOUSE, GENERAL, PRIMARY, DECLINE, QUOTE),
  ],
};
