// The April 6, 2027 consolidated election: nonpartisan papers 141 to 134 days before it (10 ILCS 5/10-6(2) after P.A. 103-600).
import type { RulesFixture } from '../../../types.ts';
import { COMMUNITY_COLLEGE_TRUSTEE } from './offices.ts';

const FILING =
  'For the Tuesday, April 6, 2027, Consolidated Election the candidate filing period for new political parties, independent and nonpartisan candidates is Monday, November 16, 2026 – Monday, November 23, 2026.';
const WRITE_IN =
  'Thursday, February 4: Last day to file a notarized declaration of intent to be a write–in candidate';

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: 'Cook County Clerk: 2027 Candidate Information',
    url: 'https://www.cookcountyclerkil.gov/elections/candidates-and-elected-officials/2027-info-candidates',
    retrievedOn: '2026-12-02',
    sha256: '1bf4c19059db52fff95093ef4ea889aa8b1f2ac9701b0ef48f76789ba524bade',
  },
  contests: [],
  cases: [
    {
      id: 'il-2027-consolidated-communityCollegeTrustee',
      office: COMMUNITY_COLLEGE_TRUSTEE,
      contest: { date: '2027-04-06', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2026-11-16', closesOn: '2026-11-23' },
        { track: 'write_in', closesOn: '2027-02-04' },
      ],
      quote: `${FILING} … ${WRITE_IN}`,
    },
  ],
};
