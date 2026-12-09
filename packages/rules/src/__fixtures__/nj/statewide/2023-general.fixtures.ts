// The 2023 November general election of the Senate and the General Assembly: the contests and the independent petitions
// of direct nomination, as the Division of Elections' 2023 general election timeline states them
// (PIPE-rules-fixtures). The independent petition is due on the primary's day, which the timeline
// names, so this fixture holds the year's contests.
import type { RulesFixture } from '../../../types.ts';
import { STATE_HOUSE, STATE_SENATE, contestsOf, generalCase } from './offices.ts';

const PRIMARY = '2023-06-06';
const GENERAL = '2023-11-07';
const DECLINE = '2023-08-18';
const DAYS =
  'June 6 – 4 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9 … November 7 General Election (Tuesday after first Monday in November) N.J.S.A. 19:2-3, N.J.S.A. 19:15-2';
const QUOTE =
  'June 6 – 4 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9 … August 18 Deadline for Independent Candidates to Decline Nomination for General Election (81 days before election) N.J.S.A. 19:13-16 … November 7 General Election (Tuesday after first Monday in November) N.J.S.A. 19:2-3, N.J.S.A. 19:15-2';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections, 2023 General Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2023-chron-general-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: '8feb97f059b3129cf8cb6119381d5a490c00558060dc4878d61ea961260530c0',
  },
  contests: [
    contestsOf('nj-statewide-2023-state-senate-contests', STATE_SENATE, PRIMARY, GENERAL, DAYS),
    contestsOf('nj-statewide-2023-state-house-contests', STATE_HOUSE, PRIMARY, GENERAL, DAYS),
  ],
  cases: [
    generalCase('nj-statewide-2023-general-state-senate', STATE_SENATE, GENERAL, PRIMARY, DECLINE, QUOTE),
    generalCase('nj-statewide-2023-general-state-house', STATE_HOUSE, GENERAL, PRIMARY, DECLINE, QUOTE),
  ],
};
