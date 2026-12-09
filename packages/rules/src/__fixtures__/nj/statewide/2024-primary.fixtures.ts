// The 2024 June primary of the U.S. Senate and House: the primary nominating petition, as the Division of
// Elections' 2024 primary election timeline states it (PIPE-rules-fixtures). The year's contests are in
// the general election fixture, whose timeline states both days.
import type { RulesFixture } from '../../../types.ts';
import { US_HOUSE, US_SENATE, primaryCase } from './offices.ts';

const PRIMARY = '2024-06-04';
const PETITION = '2024-03-25';
const QUOTE =
  'March 25 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. on or before 71st day prior to election) N.J.S.A. 19:23-14 … June 4 Primary Election Day (Tuesday after first Monday in June) N.J.S.A. 19:2-1, N.J.S.A. 19:23-40';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections, 2024 Primary Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2024-chron-primary-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: '48b1141b95ed904979cdfbf9480d172d85f3e998c40f03cc77854bebd4fe3273',
  },
  contests: [],
  cases: [
    primaryCase('nj-statewide-2024-primary-us-senate', US_SENATE, PRIMARY, 'republican', PETITION, QUOTE),
    primaryCase('nj-statewide-2024-primary-us-house', US_HOUSE, PRIMARY, 'democratic', PETITION, QUOTE),
  ],
};
