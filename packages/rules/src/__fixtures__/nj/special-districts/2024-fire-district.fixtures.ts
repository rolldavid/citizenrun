// The Division of Elections' 2024 February Fire District Election Timeline (issued on January 8, 2024): the
// annual fire district election and its nomination petition deadline.
import type { RulesFixture } from '../../../types.ts';
import { FIRE_COMMISSIONER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: '2024 February Fire District Election Timeline (Issued on January 8, 2024)',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2024-chron-fire-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: '8acf902b1f0d05a2bc44b50c6a18b94244ead698c4eb92f9ed7ac536d984d595',
  },
  contests: [
    {
      id: 'nj-2024-contests-fireCommissioner',
      office: FIRE_COMMISSIONER,
      year: 2024,
      expect: [{ date: '2024-02-17', kind: 'general', party: null }],
      quote: 'February 17 Fire District Elections (3rd Saturday in February) N.J.S.A. 40A:14-72',
    },
  ],
  cases: [
    {
      id: 'nj-2024-fire-fireCommissioner',
      office: FIRE_COMMISSIONER,
      contest: { date: '2024-02-17', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: 'not_set_by_law', closesOn: '2024-01-19', closesTime: null },
      ],
      quote:
        'January 19 Nomination Petition Filing Deadline for Fire District Elections (29 days before election) N.J.S.A. 40A:14-71',
    },
  ],
};
