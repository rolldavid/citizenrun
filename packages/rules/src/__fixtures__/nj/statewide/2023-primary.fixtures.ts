// The 2023 June primary of the Senate and the General Assembly: the primary nominating petition, as the Division of
// Elections' 2023 primary election timeline states it (PIPE-rules-fixtures). The year's contests are in
// the general election fixture, whose timeline states both days.
import type { RulesFixture } from '../../../types.ts';
import { STATE_HOUSE, STATE_SENATE, primaryCase } from './offices.ts';

const PRIMARY = '2023-06-06';
const PETITION = '2023-03-27';
const QUOTE =
  'March 27 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. on or before 71st day prior to election) N.J.S.A. 19:23-14 … June 6 Primary Election Day (Tuesday after first Monday in June) N.J.S.A. 19:2-1, N.J.S.A. 19:23-40';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections, 2023 Primary Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2023-chron-primary-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: '208f1d62e260b86df074ad065da2508a14dc9b459b17c5fa3de3ea796e0a770c',
  },
  contests: [],
  cases: [
    primaryCase('nj-statewide-2023-primary-state-senate', STATE_SENATE, PRIMARY, 'democratic', PETITION, QUOTE),
    primaryCase('nj-statewide-2023-primary-state-house', STATE_HOUSE, PRIMARY, 'republican', PETITION, QUOTE),
  ],
};
