import type { RulesFixture } from '../../../types.ts';
import { REPRESENTATIVE, SENATOR_GROUP_A } from './offices.ts';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const UNAFFILIATED =
  'Unaffiliated Candidates You must submit verified signatures with your filing officer and declare candidacy between February 28, 2022 and 5:00 p.m. on March 4, 2022*. Late submission cannot be accepted.';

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
        id: `ut-2022-general-${name}-unaffiliated`,
        office,
        contest: GENERAL,
        expect: [
          {
            track: 'independent',
            opensOn: '2022-02-28',
            closesOn: '2022-03-04',
            closesTime: '17:00',
          },
        ],
        quote: UNAFFILIATED,
      }) as const,
  ),
};
