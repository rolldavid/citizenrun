import type { RulesFixture } from '../../../types.ts';
import { REPRESENTATIVE, SENATOR_GROUP_A } from './offices.ts';

const PRIMARY = { date: '2022-06-28', kind: 'primary' } as const;
const DECLARE =
  'You must declare candidacy between Monday, February 28, 2022 and 5:00 p.m. on Friday, March 4 2022*. Late declarations cannot be accepted.';

const OFFICES = [
  ['house', REPRESENTATIVE],
  ['senate', SENATOR_GROUP_A],
] as const;

export const fixture: RulesFixture = {
  state: 'UT',
  source: {
    title: 'State of Utah 2022 Candidate Manual',
    url: 'https://vote.utah.gov/wp-content/uploads/2022/03/2022-candidate-manual.pdf',
    retrievedOn: '2026-12-04',
    sha256: '4944ef9a2b2703e9048cc6b0a19f26195676d7da8003af80c1b3a4f93a2cec9a',
  },
  contests: [],
  cases: OFFICES.map(
    ([name, office]) =>
      ({
        id: `ut-2022-primary-${name}-declaration`,
        office,
        contest: { ...PRIMARY, party: 'republican' },
        expect: [
          {
            track: 'party_primary',
            opensOn: '2022-02-28',
            closesOn: '2022-03-04',
            closesTime: '17:00',
          },
        ],
        quote: DECLARE,
      }) as const,
  ),
};
