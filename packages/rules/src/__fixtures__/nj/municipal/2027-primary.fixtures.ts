// The Division of Elections' 2027 Primary Election Timeline: the primary petition deadline of
// municipal offices (petitions filed with the municipal clerk, N.J.S.A. 19:23-6).
import type { RulesFixture } from '../../../types.ts';
import { primaryPetitionCases } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections: 2027 Primary Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2027-chron-primary-election.pdf',
    retrievedOn: '2026-12-09',
    sha256: '37394f510ff1c5a36122dadd325ac5609f08b61f71db46361a07cf58a0ad71fd',
  },
  contests: [],
  cases: primaryPetitionCases(2027, '2027-06-08', '2027-03-29', 'March 29 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. on or before 71st day prior to election) N.J.S.A. 19:23-14'),
};
