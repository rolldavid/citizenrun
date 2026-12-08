// The 2024 annual meeting and election of the Wynantskill Union Free School District, as the
// district's own legal notice publishes it (the district runs its election, PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { UNION_FREE_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Wynantskill Union Free School District, 2024-2025 Legal Notice of Budget Hearing and Vote Information',
    url: 'https://www.wynantskillufsd.org/wp-content/uploads/2024/04/2024-2025-Legal-Notice-of-Budget-Hearing-and-Vote-Information.docx.pdf',
    retrievedOn: '2026-12-07',
    sha256: '8cabe30851b440b7a5edf1ff8869d84bb82ccf4c63d2c18279271da49af0e041',
  },
  contests: [
    {
      id: 'ny-2024-contests-wynantskill',
      office: UNION_FREE_BOARD,
      year: 2024,
      expect: [{ date: '2024-05-21', kind: 'general', party: null }],
      quote: 'said vote and election will be held on Tuesday, May 21, 2024',
    },
  ],
  cases: [
    {
      id: 'ny-2024-annual-wynantskill-nonpartisan',
      office: UNION_FREE_BOARD,
      contest: { date: '2024-05-21', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2024-04-22',
          petitionDue: '2024-04-22',
          closesTime: '17:00',
        },
      ],
      quote:
        'petitions nominating candidates for the office of a member of the Board of Education shall be filed with the Clerk of said School District office in the Gardner-Dickinson School Building, not later than Monday, April 22, 2024, between 8:00 a.m. and 5:00 p.m.',
    },
  ],
};
