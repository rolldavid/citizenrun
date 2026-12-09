// The 2023 annual meeting and election of the Wynantskill Union Free School District, as the
// district's own legal notice publishes it (the district runs its election, PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { UNION_FREE_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Wynantskill Union Free School District, Budget Legal Notice 2023',
    url: 'https://www.wynantskillufsd.org/wp-content/uploads/2023/04/BUDGET-LEGAL-NOTICE-2023-Clean.docx.pdf',
    retrievedOn: '2026-12-07',
    sha256: '952d6f83c5220572a907ea43e66689128f755f9025149e5ca19acea4e839ea26',
  },
  contests: [
    {
      id: 'ny-2023-contests-wynantskill',
      office: UNION_FREE_BOARD,
      year: 2023,
      expect: [{ date: '2023-05-16', kind: 'general', party: null }],
      quote: 'said vote and election will be held on Tuesday, May 16, 2023',
    },
  ],
  cases: [
    {
      id: 'ny-2023-annual-wynantskill-nonpartisan',
      office: UNION_FREE_BOARD,
      contest: { date: '2023-05-16', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2023-04-17',
          petitionDue: '2023-04-17',
          closesTime: '17:00',
        },
      ],
      quote:
        'petitions nominating candidates for the office of a member of the Board of Education shall be filed with the Clerk of said School District office in the Gardner-Dickinson School Building, not later than Monday, April 17, 2023, between 8:00 a.m. and 5:00 p.m.',
    },
  ],
};
