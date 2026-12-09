// The Division of Elections' 2026 Primary Election Timeline: the primary petition deadline of
// municipal offices (petitions filed with the municipal clerk, N.J.S.A. 19:23-6).
import type { RulesFixture } from '../../../types.ts';
import { primaryPetitionCases } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections: 2026 Primary Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2026-chron-primary-election.pdf',
    retrievedOn: '2026-12-09',
    sha256: '677ae5d1a6e41ccdc8abbe19faa8fd72404ad94f0d659e0c886a0d172404faed',
  },
  contests: [],
  cases: primaryPetitionCases(2026, '2026-06-02', '2026-03-23', 'March 23 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. on or before 71st day prior to election) N.J.S.A. 19:23-14'),
};
