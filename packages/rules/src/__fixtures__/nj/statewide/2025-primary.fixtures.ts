// The 2025 June primary of the Governor, the Lieutenant Governor and the General Assembly: the primary nominating petition, as the Division of
// Elections' 2025 primary election timeline states it (PIPE-rules-fixtures). The year's contests are in
// the general election fixture, whose timeline states both days.
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, STATE_HOUSE, primaryCase } from './offices.ts';

const PRIMARY = '2025-06-10';
const PETITION = '2025-03-24';
const QUOTE =
  'March 24 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. 71 days before the original election date of June 3, 2025 pursuant to P.L. 2024,c.107) N.J.S.A. 19:23-14 … June 10 Primary Election Day N.J.S.A. 19:2-1, N.J.S.A. 19:23-40, as amended by P.L. 2024,c.107';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections, June 10, 2025 Primary Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2025-chron-primary-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: '53c8856ad5b12f5f1918d72d8271c8cee6bc9373fb69a8fc727ab4bb5807f74b',
  },
  contests: [],
  cases: [
    primaryCase('nj-statewide-2025-primary-governor', GOVERNOR, PRIMARY, 'democratic', PETITION, QUOTE),
    primaryCase('nj-statewide-2025-primary-state-house', STATE_HOUSE, PRIMARY, 'republican', PETITION, QUOTE),
  ],
};
