// The Division of Elections' 2025 Primary Election Timeline: the primary petition deadline of
// municipal offices (petitions filed with the municipal clerk, N.J.S.A. 19:23-6).
import type { RulesFixture } from '../../../types.ts';
import { primaryPetitionCases } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections: 2025 Primary Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2025-chron-primary-election.pdf',
    retrievedOn: '2026-12-09',
    sha256: '53c8856ad5b12f5f1918d72d8271c8cee6bc9373fb69a8fc727ab4bb5807f74b',
  },
  contests: [],
  cases: primaryPetitionCases(2025, '2025-06-10', '2025-03-24', 'March 24 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. 71 days before the original election date of June 3, 2025 pursuant to P.L. 2024,c.107) N.J.S.A. 19:23-14'),
};
