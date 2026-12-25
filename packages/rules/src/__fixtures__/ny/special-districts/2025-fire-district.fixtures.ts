// The Copake Fire District's legal notice of its annual election of December 9, 2025, as the Town
// of Copake posted it on November 20, 2025. A fire district runs its own election, so its dated
// notice is the official source for it.
import type { RulesFixture } from '../../../types.ts';
import { FIRE_COMMISSIONER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Copake Fire District: legal notice of the annual election of December 9, 2025',
    url: 'https://townofcopakeny.gov/public-notice-copake-fire-district-6/',
    retrievedOn: '2026-12-07',
    sha256: '885e1dd231ef4a9a39117aacf1af0ead0d320f4dca2007d051f0be16304e7d45',
  },
  contests: [
    {
      id: 'ny-2025-contests-fireCommissioner',
      office: FIRE_COMMISSIONER,
      year: 2025,
      expect: [{ date: '2025-12-09', kind: 'general', party: null }],
      quote:
        'NOTICE IS HEREBY GIVEN that the Annual Election of the Copake Fire District will take place on December 9, 2025 between the hours of 6:00 p.m. and 9:00 p.m.',
    },
  ],
  cases: [
    {
      id: 'ny-2025-fire-fireCommissioner',
      office: FIRE_COMMISSIONER,
      contest: { date: '2025-12-09', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: 'not_set_by_law', closesOn: '2025-11-19', closesTime: null }],
      quote:
        'Any candidates for District Office shall have filed their names and the position they are seeking with the Secretary of the Copake Fire District, at the fire house at 390 County Route 7A (Center Hill Road), Copake, New York no later than twenty days before the election, November 19, 2025.',
    },
  ],
};
