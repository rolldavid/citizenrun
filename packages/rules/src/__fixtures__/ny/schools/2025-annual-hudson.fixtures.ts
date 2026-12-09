// The 2025 annual election of the Hudson City School District, as the district's own notice
// publishes it (the district runs its election, PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CITY_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Hudson City School District, Board of Education Member Nominating Petitions Due April 30, 2025',
    url: 'https://www.hudsoncsd.org/2025/04/18/board-of-education-member-nominating-petitions-due-april-30-2025/',
    retrievedOn: '2026-12-07',
    sha256: '7dcba6012d9f2653cb3bb8d322d1e2d863d51c70ff2c6eb09303a012868faf33',
  },
  contests: [
    {
      id: 'ny-2025-contests-hudson',
      office: CITY_BOARD,
      year: 2025,
      expect: [{ date: '2025-05-20', kind: 'general', party: null }],
      quote: 'The Hudson City School District Board of Education has three board member seats up for election on May 20, 2025.',
    },
  ],
  cases: [
    {
      id: 'ny-2025-annual-hudson-nonpartisan',
      office: CITY_BOARD,
      contest: { date: '2025-05-20', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2025-04-30',
          petitionDue: '2025-04-30',
        },
      ],
      quote: 'Nominating Petitions are due on April 30, 2025.',
    },
  ],
};
