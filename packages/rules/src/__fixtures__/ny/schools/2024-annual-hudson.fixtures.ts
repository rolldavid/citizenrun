// The 2024 annual election of the Hudson City School District, as the district's own notice
// publishes it (the district runs its election, PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CITY_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Hudson City School District, Hudson CSD 2024-25 Budget Vote and Board of Education Election',
    url: 'https://www.hudsoncsd.org/2024/04/30/hudson-csd-2024-25-budget-vote-and-board-of-education-election/',
    retrievedOn: '2026-12-07',
    sha256: 'db58184fd1fb904f47eea7428b106e30b2b653e410724eb88fdf150f7212935e',
  },
  contests: [
    {
      id: 'ny-2024-contests-hudson',
      office: CITY_BOARD,
      year: 2024,
      expect: [{ date: '2024-05-21', kind: 'general', party: null }],
      quote: 'will take place on Tuesday, May 21, 2024',
    },
  ],
  cases: [
    {
      id: 'ny-2024-annual-hudson-nonpartisan',
      office: CITY_BOARD,
      contest: { date: '2024-05-21', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2024-05-01',
          petitionDue: '2024-05-01',
          closesTime: '17:00',
        },
      ],
      quote: 'Nominating petitions are due to the Board of Education Clerk at 5 p.m. on Wednesday, May 1, 2024.',
    },
  ],
};
