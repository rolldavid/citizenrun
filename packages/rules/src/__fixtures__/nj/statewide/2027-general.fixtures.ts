// The 2027 November general election of the Senate and the General Assembly: the contests and the independent petitions
// of direct nomination, as the Division of Elections' 2027 general election timeline states them
// (PIPE-rules-fixtures). The independent petition is due on the primary's day, which the timeline
// names, so this fixture holds the year's contests.
import type { RulesFixture } from '../../../types.ts';
import { STATE_HOUSE, STATE_SENATE, contestsOf, generalCase } from './offices.ts';

const PRIMARY = '2027-06-08';
const GENERAL = '2027-11-02';
const DECLINE = '2027-08-13';
const DAYS =
  'June 8 – by 4:00 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9 … November 2 – from 6:00 a.m. to 8:00 p.m. General Election (Tuesday after first Monday in November from 6:00 a.m. to 8:00 p.m.) N.J.S.A. 19:2-3; N.J.S.A. 19:15-2';
const QUOTE =
  'June 8 – by 4:00 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9 … August 13 Deadline for Independent Candidates to Decline Nomination for General Election (81 days before election) N.J.S.A. 19:13-16 … November 2 – from 6:00 a.m. to 8:00 p.m. General Election (Tuesday after first Monday in November from 6:00 a.m. to 8:00 p.m.) N.J.S.A. 19:2-3; N.J.S.A. 19:15-2';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections, 2027 General Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2027-chron-general-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: '12b01431e9d41739c8fffba6495c261ade35ba262bc1f760e9fa8bff65c10574',
  },
  contests: [
    contestsOf('nj-statewide-2027-state-senate-contests', STATE_SENATE, PRIMARY, GENERAL, DAYS),
    contestsOf('nj-statewide-2027-state-house-contests', STATE_HOUSE, PRIMARY, GENERAL, DAYS),
  ],
  cases: [
    generalCase('nj-statewide-2027-general-state-senate', STATE_SENATE, GENERAL, PRIMARY, DECLINE, QUOTE),
    generalCase('nj-statewide-2027-general-state-house', STATE_HOUSE, GENERAL, PRIMARY, DECLINE, QUOTE),
  ],
};
