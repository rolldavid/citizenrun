// The May 10, 2027 Friendship Heights Village Council election, as the village's council page
// announces it. A date the election authority has published, not one computed here (D-380).
import type { RulesFixture } from '../../../types.ts';
import { FRIENDSHIP_HEIGHTS_COUNCIL } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: 'Village of Friendship Heights: Village Council page, 2027 Village Council Election',
    url: 'https://friendshipheightsmd.gov/village-council/',
    retrievedOn: '2026-12-07',
    sha256: 'b2e5599ac2ff5876038142a834ae7478250293db1cff07f1a906a072ce391957',
  },
  contests: [
    {
      id: 'md-2027-contests-friendshipHeightsCouncil',
      office: FRIENDSHIP_HEIGHTS_COUNCIL,
      year: 2027,
      expect: [{ date: '2027-05-10', kind: 'general', party: null }],
      quote: 'Village Council election will take place on May 10, 2027.',
    },
    {
      id: 'md-2026-contests-friendshipHeightsCouncil',
      office: FRIENDSHIP_HEIGHTS_COUNCIL,
      year: 2026,
      expect: [],
      quote: 'Elections are held every odd-numbered year on the second Monday of May.',
    },
  ],
  cases: [],
};
