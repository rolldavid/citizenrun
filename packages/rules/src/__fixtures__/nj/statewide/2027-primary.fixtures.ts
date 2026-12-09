// The 2027 June primary of the Senate and the General Assembly: the primary nominating petition, as the Division of
// Elections' 2027 primary election timeline states it (PIPE-rules-fixtures). The year's contests are in
// the general election fixture, whose timeline states both days.
import type { RulesFixture } from '../../../types.ts';
import { STATE_HOUSE, STATE_SENATE, primaryCase } from './offices.ts';

const PRIMARY = '2027-06-08';
const PETITION = '2027-03-29';
const QUOTE =
  'March 29 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. on or before 71st day prior to election) N.J.S.A. 19:23-14 … June 8 Primary Election Day (Tuesday after first Monday in June) N.J.S.A. 19:2-1, N.J.S.A. 19:23-40';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections, 2027 Primary Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2027-chron-primary-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: '37394f510ff1c5a36122dadd325ac5609f08b61f71db46361a07cf58a0ad71fd',
  },
  contests: [],
  cases: [
    primaryCase('nj-statewide-2027-primary-state-senate', STATE_SENATE, PRIMARY, 'republican', PETITION, QUOTE),
    primaryCase('nj-statewide-2027-primary-state-house', STATE_HOUSE, PRIMARY, 'democratic', PETITION, QUOTE),
  ],
};
