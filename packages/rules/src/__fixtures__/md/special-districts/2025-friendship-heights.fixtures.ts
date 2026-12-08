// The May 12, 2025 Friendship Heights Village Council election, from the village's information for
// council candidates (dated 2/28/25). The village runs its own election, so its notice is the
// election authority's own publication.
import type { RulesFixture } from '../../../types.ts';
import { FRIENDSHIP_HEIGHTS_COUNCIL } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: 'Village of Friendship Heights: Information for Village Council Candidates, 2025',
    url: 'https://friendshipheightsmd.gov/wp-content/uploads/2025/02/1.-CouncilCandidateInfo2025.docx-Google-Docs.pdf',
    retrievedOn: '2026-12-07',
    sha256: '0ed3124db091d7713383be3da86a3daf5fe9f4e3d2d60b281f276485788fed38',
  },
  contests: [
    {
      id: 'md-2025-contests-friendshipHeightsCouncil',
      office: FRIENDSHIP_HEIGHTS_COUNCIL,
      year: 2025,
      expect: [{ date: '2025-05-12', kind: 'general', party: null }],
      quote: 'Election Date: Monday, May 12, 2025',
    },
  ],
  cases: [],
};
