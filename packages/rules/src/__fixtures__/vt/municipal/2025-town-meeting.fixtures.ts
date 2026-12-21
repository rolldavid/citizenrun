// The Town of Brattleboro's notice of its March 2025 town elections, held by Australian ballot: the
// day of the annual meeting (17 V.S.A. § 2640(a)) and the petition deadline (§ 2681(a)(1)(A)).
import type { RulesFixture } from '../../../types.ts';
import { townMeetingParts } from './offices.ts';

const parts = townMeetingParts(
  2025,
  { meeting: '2025-03-04', due: '2025-01-27' },
  {
    meeting: 'Town elections will be Tuesday, March 4 at the American Legion',
    petitions:
      'Petitions for Town Officers and WSESD Board Members must contain at least 30 valid signatures of registered Brattleboro voters and be filed in the clerk’s office no later than Monday, January 27 by 5 p.m. to have their name placed on the ballot.',
  },
  false,
);

export const fixture: RulesFixture = {
  state: 'VT',
  source: {
    title: 'Town of Brattleboro: Petitions Available for March 4 Elections & RTM 2025',
    url: 'https://brattleboro.gov/blog/march-elections-and-rtm-2025',
    retrievedOn: '2026-12-15',
    sha256: '8a783fda10c9c935d8eae2e567bf3e751404464ad08435b2338412613dc307f2',
  },
  contests: parts.contests,
  cases: parts.cases,
};
