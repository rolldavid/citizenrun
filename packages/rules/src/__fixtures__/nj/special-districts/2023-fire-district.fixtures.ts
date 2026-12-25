// The Division of Elections' 2023 February Fire District Election Timeline (issued on December 7, 2022): the
// annual fire district election and its nomination petition deadline.
import type { RulesFixture } from '../../../types.ts';
import { FIRE_COMMISSIONER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: '2023 February Fire District Election Timeline (Issued on December 7, 2022)',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2023-chron-fire-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'fb911cd5b9215e114d92a34a9d599114ace4f100d3a72d73bc558a1de09f9970',
  },
  contests: [
    {
      id: 'nj-2023-contests-fireCommissioner',
      office: FIRE_COMMISSIONER,
      year: 2023,
      expect: [{ date: '2023-02-18', kind: 'general', party: null }],
      quote: 'February 18 Fire District Elections (3rd Saturday in February) N.J.S.A. 40A:14-72',
    },
  ],
  cases: [
    {
      id: 'nj-2023-fire-fireCommissioner',
      office: FIRE_COMMISSIONER,
      contest: { date: '2023-02-18', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: 'not_set_by_law', closesOn: '2023-01-20', closesTime: null },
      ],
      quote:
        'January 20 Nomination Petition Filing Deadline for Fire District Elections (29 days before election) N.J.S.A. 40A:14-71',
    },
  ],
};
