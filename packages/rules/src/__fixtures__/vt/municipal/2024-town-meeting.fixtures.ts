// The Town of Brattleboro's notice of its March 2024 town elections, held by Australian ballot: the
// day of the annual meeting (17 V.S.A. § 2640(a)) and the petition deadline (§ 2681(a)(1)(A)).
import type { RulesFixture } from '../../../types.ts';
import { townMeetingParts } from './offices.ts';

const parts = townMeetingParts(
  2024,
  { meeting: '2024-03-05', due: '2024-01-29' },
  {
    meeting: 'Town elections will be Tuesday, March 5, 2024 at the American Legion',
    petitions:
      'Petitions for Town Officers and WSESD Board Members must contain at least 30 valid signatures of registered Brattleboro voters and be filed in the clerk’s office no later than Monday, January 29, 2024 at 5 p.m. to have their name placed on the ballot.',
  },
  false,
);

export const fixture: RulesFixture = {
  state: 'VT',
  source: {
    title: 'Town of Brattleboro: Petitions for March 2024 Elections Now Available',
    url: 'https://brattleboro.gov/blog/petitions-for-march-2024-elections-now-available',
    retrievedOn: '2026-12-15',
    sha256: '3798882676d0b1d19eca5e9e91a219df565a65c2746203e6844f062a8d2b8519',
  },
  contests: parts.contests,
  cases: parts.cases,
};
