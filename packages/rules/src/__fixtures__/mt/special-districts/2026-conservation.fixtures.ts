// The conservation district supervisors' filing for the November 3, 2026 general election, as the
// Lake County election administrator's "2026 County Positions Open for Filing" publishes it: the
// district's three seats in the window of the June 2 primary (13-1-502(1) and (2) from Chapter 643
// of 2025; PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CONSERVATION_SUPERVISOR } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title: 'Lake County Election Department, 2026 County Positions Open for Filing',
    url: 'https://www.lakemt.gov/DocumentCenter/View/3905',
    retrievedOn: '2026-12-07',
    sha256: 'c91114ecd45506073e92f421584c1fa4171ae6911b277932db41c29d34446d00',
  },
  contests: [],
  cases: [
    {
      id: 'mt-2026-conservation-supervisor-filing',
      office: CONSERVATION_SUPERVISOR,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2026-02-17', closesOn: '2026-03-04' }],
      quote:
        '2026 COUNTY POSITIONS OPEN FOR FILING June 2, 2026, Primary Election FILING OPENS: 8 AM FEBRUARY 17, 2026 FILING CLOSES: 5 PM MARCH 4, 2026 … LAKE COUNTY CONSERVATION DISTRICT',
    },
  ],
};
