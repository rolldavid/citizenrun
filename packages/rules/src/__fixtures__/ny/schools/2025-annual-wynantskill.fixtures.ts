// The 2025 annual meeting and election of the Wynantskill Union Free School District, as the
// district's own legal notice publishes it (the district runs its election, PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { UNION_FREE_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Wynantskill Union Free School District, 2025-2026 Legal Notice of Budget Hearing and Vote Information',
    url: 'https://www.wynantskillufsd.org/wp-content/uploads/2025/05/2025-2026-Legal-Notice-of-Budget-Hearing-and-Vote-Information.pdf',
    retrievedOn: '2026-12-07',
    sha256: '5e3c7f6acd5161706a1884de317ab5eda1a2750a733a31ebbe0377651312378a',
  },
  contests: [
    {
      id: 'ny-2025-contests-wynantskill',
      office: UNION_FREE_BOARD,
      year: 2025,
      expect: [{ date: '2025-05-20', kind: 'general', party: null }],
      quote: 'said vote and election will be held on Tuesday, May 20, 2025',
    },
  ],
  cases: [
    {
      id: 'ny-2025-annual-wynantskill-nonpartisan',
      office: UNION_FREE_BOARD,
      contest: { date: '2025-05-20', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2025-04-21',
          petitionDue: '2025-04-21',
          closesTime: '17:00',
        },
      ],
      quote:
        'petitions nominating candidates for the office of a member of the Board of Education shall be filed with the Clerk of said School District office in the Gardner-Dickinson School Building, not later than Monday, April 21, 2025, between 8:00 a.m. and 5:00 p.m.',
    },
  ],
};
