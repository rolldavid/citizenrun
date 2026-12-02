// The April 1, 2025 consolidated election: the 141st day before it fell on Veterans' Day, 11 November 2024, and the window opened the next day.
import type { RulesFixture } from '../../../types.ts';
import { COMMUNITY_COLLEGE_TRUSTEE } from './offices.ts';

const FILING =
  'For the Tuesday, April 1, 2025 Consolidated Election the candidate filing period for new political parties, nonpartisan and independent candidates is Tuesday, November 12 – Monday, November 18.';
const WRITE_IN =
  'Thursday, January 30: Last day to file a notarized declaration of intent to be a write–in candidate';

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: 'Cook County Clerk: 2025 Candidate Information',
    url: 'https://www.cookcountyclerkil.gov/elections/candidates-and-elected-officials/2025-info-candidates',
    retrievedOn: '2026-12-02',
    sha256: '114febc44934244893bbba12fd894b50477c49f463e400820f039060a5afe403',
  },
  contests: [],
  cases: [
    {
      id: 'il-2025-consolidated-communityCollegeTrustee',
      office: COMMUNITY_COLLEGE_TRUSTEE,
      contest: { date: '2025-04-01', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2024-11-12', closesOn: '2024-11-18' },
        { track: 'write_in', closesOn: '2025-01-30' },
      ],
      quote: `${FILING} … ${WRITE_IN}`,
    },
  ],
};
