// The Copake Fire District's legal notice of its annual election of December 10, 2024, as the Town
// of Copake posted it on November 25, 2024. A fire district runs its own election, so its dated
// notice is the official source for it.
import type { RulesFixture } from '../../../types.ts';
import { FIRE_COMMISSIONER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Copake Fire District: legal notice of the annual election of December 10, 2024',
    url: 'https://townofcopakeny.gov/public-notice-copake-fire-district-4/',
    retrievedOn: '2026-12-07',
    sha256: 'db216f617e0562df63ef01f05bef9331cb7b16e9e5ce21bf8ec877e89284695f',
  },
  contests: [
    {
      id: 'ny-2024-contests-fireCommissioner',
      office: FIRE_COMMISSIONER,
      year: 2024,
      expect: [{ date: '2024-12-10', kind: 'general', party: null }],
      quote:
        'NOTICE IS HEREBY GIVEN that the Annual Election of the Copake Fire District will take place on December 10, 2024 between the hours of 6:00 p.m. and 9:00 p.m.',
    },
  ],
  cases: [
    {
      id: 'ny-2024-fire-fireCommissioner',
      office: FIRE_COMMISSIONER,
      contest: { date: '2024-12-10', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: 'not_set_by_law', closesOn: '2024-11-20', closesTime: null }],
      quote:
        'Any candidates for District Office shall have filed their names and the position they are seeking with the Secretary of the Copake Fire District, at the fire house at 390 County Route 7A (Center Hill Road), Copake, New York no later than twenty days before the election, November 20, 2024.',
    },
  ],
};
