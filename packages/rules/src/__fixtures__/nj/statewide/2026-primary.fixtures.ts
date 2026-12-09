// The 2026 June primary of the U.S. Senate and House: the primary nominating petition, as the Division of
// Elections' 2026 primary election timeline states it (PIPE-rules-fixtures). The year's contests are in
// the general election fixture, whose timeline states both days.
import type { RulesFixture } from '../../../types.ts';
import { US_HOUSE, US_SENATE, primaryCase } from './offices.ts';

const PRIMARY = '2026-06-02';
const PETITION = '2026-03-23';
const QUOTE =
  'March 23 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. on or before 71st day prior to election) N.J.S.A. 19:23-14 … June 2 Primary Election Day (Tuesday after first Monday in June) N.J.S.A. 19:2-1, N.J.S.A. 19:23-40';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections, 2026 Primary Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2026-chron-primary-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: '677ae5d1a6e41ccdc8abbe19faa8fd72404ad94f0d659e0c886a0d172404faed',
  },
  contests: [],
  cases: [
    primaryCase('nj-statewide-2026-primary-us-senate', US_SENATE, PRIMARY, 'democratic', PETITION, QUOTE),
    primaryCase('nj-statewide-2026-primary-us-house', US_HOUSE, PRIMARY, 'republican', PETITION, QUOTE),
  ],
};
