import type { RulesFixture } from '../../../types.ts';
import { DELEGATE, SENATOR, US_REPRESENTATIVE } from './offices.ts';

// The Monroe County Clerk's notice of the candidate filing period for the 2022 primary, which names
// the U.S. House of Representatives, the State Senate and the House of Delegates among the offices
// filed with the Secretary of State.
const NOTICE =
  'Candidate Filing for the May 10, 2022 Primary Election begins on January 10th, 2022 and runs through Midnight on January 29, 2022.';

const PRIMARY = { date: '2022-05-10', kind: 'primary', party: 'republican' } as const;
const WINDOW = { opensOn: '2022-01-10', closesOn: '2022-01-29', closesTime: null } as const;

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title: 'Candidate Filing for 2022',
    url: 'https://www.monroecountywv.gov/news/candidate-filing-for-2022/201',
    retrievedOn: '2026-12-07',
    sha256: 'cfb108d192401cdb3b6500d6593f3d38d3caef34d0f9b2fd3ff3bdffcbab46ee',
  },
  contests: [],
  cases: [
    {
      id: 'wv-2022-senate-primary',
      office: SENATOR,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', ...WINDOW }],
      quote: NOTICE,
    },
    {
      id: 'wv-2022-house-primary',
      office: DELEGATE,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [{ track: 'party_primary', ...WINDOW }],
      quote: NOTICE,
    },
    {
      id: 'wv-2022-us-house-primary',
      office: US_REPRESENTATIVE,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', ...WINDOW }],
      quote: NOTICE,
    },
  ],
};
