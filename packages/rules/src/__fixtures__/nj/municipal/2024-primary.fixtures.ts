// The Division of Elections' 2024 Primary Election Timeline: the primary petition deadline of
// municipal offices (petitions filed with the municipal clerk, N.J.S.A. 19:23-6).
import type { RulesFixture } from '../../../types.ts';
import { primaryPetitionCases } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections: 2024 Primary Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2024-chron-primary-election.pdf',
    retrievedOn: '2026-12-09',
    sha256: '48b1141b95ed904979cdfbf9480d172d85f3e998c40f03cc77854bebd4fe3273',
  },
  contests: [],
  cases: primaryPetitionCases(2024, '2024-06-04', '2024-03-25', 'March 25 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. on or before 71st day prior to election) N.J.S.A. 19:23-14'),
};
