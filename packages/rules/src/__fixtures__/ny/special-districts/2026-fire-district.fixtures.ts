// The Copake Fire District's legal notice of its annual election of December 8, 2026, as the Town
// of Copake posted it on November 18, 2026. A fire district runs its own election, so its dated
// notice is the official source for it.
import type { RulesFixture } from '../../../types.ts';
import { FIRE_COMMISSIONER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Copake Fire District: legal notice of the annual election of December 8, 2026',
    url: 'https://townofcopakeny.gov/public-notice-copake-fire-district-8/',
    retrievedOn: '2026-12-07',
    sha256: '948700e01f91341a79b12d8a8f9dcd92a3d58069ea2744113cd815087a6a1f36',
  },
  contests: [
    {
      id: 'ny-2026-contests-fireCommissioner',
      office: FIRE_COMMISSIONER,
      year: 2026,
      expect: [{ date: '2026-12-08', kind: 'general', party: null }],
      quote:
        'NOTICE IS HEREBY GIVEN that the Annual Election of the Copake Fire District will take place on December 8, 2026 between the hours of 6:00 p.m. and 9:00 p.m.',
    },
  ],
  cases: [
    {
      id: 'ny-2026-fire-fireCommissioner',
      office: FIRE_COMMISSIONER,
      contest: { date: '2026-12-08', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: 'not_set_by_law', closesOn: '2026-11-18', closesTime: null }],
      quote:
        'Any candidates for District Office shall have filed their names and the position they are seeking with the Secretary of the Copake Fire District, at the fire house at 390 County Route 7A (Center Hill Road), Copake, New York, no later than twenty days before the election, November 18, 2026.',
    },
  ],
};
