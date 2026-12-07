// The Republican Party's committee contest at the June 16, 2026 primary, from the party plan the
// Board of Elections published (D.C. Code 1-1001.08(l)(1)).
import type { RulesFixture } from '../../../types.ts';
import { REPUBLICAN_COMMITTEE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'DC',
  source: {
    title: 'District of Columbia Board of Elections, DC Republican 2026 Party Plan for Committee Offices',
    url: 'https://dcboe.org/getmedia/6b2fde21-0d9a-4039-b281-3bfe0d93fce6/REP-2026-PARTY-PLAN_WEBSITE-VERSION.pdf',
    retrievedOn: '2026-12-07',
    sha256: '0956e84daedeb7e5b2cd08634696ee9faee265b9119c9d0f1e1de5d49792c360',
  },
  contests: [
    {
      id: 'dc-2026-republican-committee-contests',
      office: REPUBLICAN_COMMITTEE,
      year: 2026,
      expect: [{ date: '2026-06-16', kind: 'primary', party: 'republican' }],
      quote:
        'Pursuant to DC Official Code § 1-1001.08(l)(1), the Chair of the DC Republican Party, indicated that the DC Board of Elections will conduct an election for the Party’s local committee officials in the June 16, 2026 Primary Election.',
    },
  ],
  cases: [],
};
