// The 2026 annual election of the Hudson City School District, as the district's own notice
// publishes it (the district runs its election, PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CITY_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Hudson City School District, Nominating Petitions are Available',
    url: 'https://www.hudsoncsd.org/2026/04/01/nominating-petitions-are-available/',
    retrievedOn: '2026-12-07',
    sha256: '41a7c97a481522e5f85cfac8838288416774f06a73b1f1a1fad2ddf2c661ce8e',
  },
  contests: [
    {
      id: 'ny-2026-contests-hudson',
      office: CITY_BOARD,
      year: 2026,
      expect: [{ date: '2026-05-19', kind: 'general', party: null }],
      quote: 'The Hudson City School District will elect new members to the Board of Education on May 19, 2026 as part of the annual school election and budget vote.',
    },
  ],
  cases: [
    {
      id: 'ny-2026-annual-hudson-nonpartisan',
      office: CITY_BOARD,
      contest: { date: '2026-05-19', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2026-04-29',
          petitionDue: '2026-04-29',
          closesTime: '17:00',
        },
      ],
      quote: 'Nominating petitions are due by 5 p.m. on April 29, 2026.',
    },
  ],
};
