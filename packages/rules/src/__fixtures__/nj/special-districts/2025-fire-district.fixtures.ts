// The Division of Elections' 2025 February Fire District Election Timeline (issued on November 29, 2024): the
// annual fire district election and its nomination petition deadline.
import type { RulesFixture } from '../../../types.ts';
import { FIRE_COMMISSIONER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: '2025 February Fire District Election Timeline (Issued on November 29, 2024)',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2025-chron-fire-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: '6fa481645b9526a88df0d10951e0a0928d2d5abad5011877b3c67ebe0643d238',
  },
  contests: [
    {
      id: 'nj-2025-contests-fireCommissioner',
      office: FIRE_COMMISSIONER,
      year: 2025,
      expect: [{ date: '2025-02-15', kind: 'general', party: null }],
      quote: 'February 15 Fire District Elections (3rd Saturday in February) N.J.S.A. 40A:14-72',
    },
  ],
  cases: [
    {
      id: 'nj-2025-fire-fireCommissioner',
      office: FIRE_COMMISSIONER,
      contest: { date: '2025-02-15', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: 'not_set_by_law', closesOn: '2025-01-17', closesTime: null },
      ],
      quote:
        'January 17 Nomination Petition Filing Deadline for Fire District Elections (29 days before election) N.J.S.A. 40A:14-71',
    },
  ],
};
