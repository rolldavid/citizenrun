// The 2021 annual meeting and election of the Wynantskill Union Free School District, as the
// district's own legal notice publishes it (the district runs its election, PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { UNION_FREE_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Wynantskill Union Free School District, Budget Legal Notice 2021',
    url: 'https://www.wynantskillufsd.org/wp-content/uploads/2021/03/BUDGET-LEGAL-NOTICE-2021-publish-4x.pdf',
    retrievedOn: '2026-12-07',
    sha256: '4a64073b2981c47242c7de22cd83e6f080f2c75b43cb2741dc5b25904613d381',
  },
  contests: [
    {
      id: 'ny-2021-contests-wynantskill',
      office: UNION_FREE_BOARD,
      year: 2021,
      expect: [{ date: '2021-05-18', kind: 'general', party: null }],
      quote: 'said vote and election will be held on Tuesday, May 18, 2021',
    },
  ],
  cases: [
    {
      id: 'ny-2021-annual-wynantskill-nonpartisan',
      office: UNION_FREE_BOARD,
      contest: { date: '2021-05-18', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2021-04-19',
          petitionDue: '2021-04-19',
          closesTime: '17:00',
        },
      ],
      quote:
        'petitions nominating candidates for the office of member of the Board of Education shall be filed with the Clerk of said School District office in the Gardner-Dickinson School Building, not later than Monday, April 19, 2021, between 8:00 a.m. and 5:00 p.m.',
    },
  ],
};
