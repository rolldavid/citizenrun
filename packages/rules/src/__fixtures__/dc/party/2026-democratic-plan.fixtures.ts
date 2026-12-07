// The Democratic Party's committee contest at the June 16, 2026 primary, from the party plan the
// Board of Elections published (D.C. Code 1-1001.08(l)(1)).
import type { RulesFixture } from '../../../types.ts';
import { DEMOCRATIC_COMMITTEE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'DC',
  source: {
    title: 'District of Columbia Board of Elections, DC Democratic 2026 Party Plan for Committee Offices',
    url: 'https://dcboe.org/getmedia/9facfe16-4846-4842-bb82-d68ab2a8a76b/DEM-2026-PARTY-PLAN_WEBSITE-VERSION.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'f3363b30df6e21e6c6dfb740d580de6f6bb25f9020e8726975a3ac00bc7b4774',
  },
  contests: [
    {
      id: 'dc-2026-democratic-committee-contests',
      office: DEMOCRATIC_COMMITTEE,
      year: 2026,
      expect: [{ date: '2026-06-16', kind: 'primary', party: 'democratic' }],
      quote:
        'Pursuant to DC Official Code § 1-1001.08(l)(1), the Chair of the DC Democratic Party, indicated that the DC Board of Elections will conduct an election for the Party’s local committee officials in the June 16, 2026 Primary Election.',
    },
  ],
  cases: [],
};
