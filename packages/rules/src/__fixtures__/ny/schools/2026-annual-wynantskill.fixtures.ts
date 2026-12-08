// The 2026 annual meeting and election of the Wynantskill Union Free School District, as the
// district's own legal notice publishes it (the district runs its election, PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { UNION_FREE_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Wynantskill Union Free School District, 2026-27 Legal Notice of Budget Hearing and Vote Information',
    url: 'https://www.wynantskillufsd.org/wp-content/uploads/2026/04/2026-27-Legal-Notice-of-Budget-Hearing-and-Vote-Information.pdf',
    retrievedOn: '2026-12-07',
    sha256: '2ff6a06d459e6560ca5ab5bcf646f7f31b6f77673058ff50a5e71cbf071ead68',
  },
  contests: [
    {
      id: 'ny-2026-contests-wynantskill',
      office: UNION_FREE_BOARD,
      year: 2026,
      expect: [{ date: '2026-05-19', kind: 'general', party: null }],
      quote: 'said vote and election will be held on Tuesday, May 19, 2026',
    },
  ],
  cases: [
    {
      id: 'ny-2026-annual-wynantskill-nonpartisan',
      office: UNION_FREE_BOARD,
      contest: { date: '2026-05-19', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2026-04-20',
          petitionDue: '2026-04-20',
          closesTime: '17:00',
        },
      ],
      quote:
        'petitions nominating candidates for the office of a member of the Board of Education shall be filed with the Clerk of said School District office in the Gardner-Dickinson School Building, not later than Monday, April 20, 2026, between 8:00 a.m. and 5:00 p.m.',
    },
  ],
};
