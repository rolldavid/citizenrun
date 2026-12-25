// The Division of Elections' 2026 February Fire District Election Timeline (updated on January 13, 2026): the
// annual fire district election and its nomination petition deadline.
import type { RulesFixture } from '../../../types.ts';
import { FIRE_COMMISSIONER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: '2026 February Fire District Election Timeline (Updated on January 13, 2026)',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2026-chron-fire-election-0113.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'f00e779a1ff86ba1180054f438e602c56080626add12645248b13faece00dcd2',
  },
  contests: [
    {
      id: 'nj-2026-contests-fireCommissioner',
      office: FIRE_COMMISSIONER,
      year: 2026,
      expect: [{ date: '2026-02-21', kind: 'general', party: null }],
      quote: 'February 21 Fire District Elections (3rd Saturday in February) N.J.S.A. 40A:14-72',
    },
  ],
  cases: [
    {
      id: 'nj-2026-fire-fireCommissioner',
      office: FIRE_COMMISSIONER,
      contest: { date: '2026-02-21', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: 'not_set_by_law', closesOn: '2026-01-23', closesTime: null },
      ],
      quote:
        'January 23 Nomination Petition Filing Deadline for Fire District Elections (29 days before election) N.J.S.A. 40A:14-71',
    },
  ],
};
