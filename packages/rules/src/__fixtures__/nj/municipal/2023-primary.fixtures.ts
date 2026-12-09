// The Division of Elections' 2023 Primary Election Timeline: the primary petition deadline of
// municipal offices (petitions filed with the municipal clerk, N.J.S.A. 19:23-6).
import type { RulesFixture } from '../../../types.ts';
import { primaryPetitionCases } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections: 2023 Primary Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2023-chron-primary-election.pdf',
    retrievedOn: '2026-12-09',
    sha256: '208f1d62e260b86df074ad065da2508a14dc9b459b17c5fa3de3ea796e0a770c',
  },
  contests: [],
  cases: primaryPetitionCases(2023, '2023-06-06', '2023-03-27', 'March 27 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. on or before 71st day prior to election) N.J.S.A. 19:23-14'),
};
