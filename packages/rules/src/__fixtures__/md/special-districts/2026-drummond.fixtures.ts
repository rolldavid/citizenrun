// The May 4, 2026 Drummond village election, from the Village of Drummond's own event notice
// (event dated 2026-05-04). The village runs its own election, so its notice is the election
// authority's own publication.
import type { RulesFixture } from '../../../types.ts';
import { DRUMMOND_COMMITTEE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: 'Village of Drummond: Village Election, May 4, 2026 (event notice)',
    url: 'https://drummondmd.gov/event/village-election/',
    retrievedOn: '2026-12-07',
    sha256: '467f8f2eea5ff5c24c4c477f219ce7d7d26a449ccf120dda351bcd41f799a107',
  },
  contests: [
    {
      id: 'md-2026-contests-drummondCommittee',
      office: DRUMMOND_COMMITTEE,
      year: 2026,
      expect: [{ date: '2026-05-04', kind: 'general', party: null }],
      quote: 'The Village Council Election will be held in person on Monday, May 4',
    },
  ],
  cases: [],
};
