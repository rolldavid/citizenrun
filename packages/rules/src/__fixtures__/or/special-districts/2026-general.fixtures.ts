// The Secretary of State's 2026 Elections Calendar: the November 3, 2026 general election, at which
// people's utility district directors are elected (ORS 261.410).
import type { RulesFixture } from '../../../types.ts';
import { PUD_DIRECTOR } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title: 'Oregon Secretary of State: 2026 Elections Calendar',
    url: 'https://sos.oregon.gov/Elections/Documents/Current-Elections-Calendar.Pdf',
    retrievedOn: '2026-12-09',
    sha256: '1584c5871351142450cd5c9217e395e49f8e887217522539412b5301c0f29c75',
  },
  contests: [
    {
      id: 'or-2026-contests-pudDirector',
      office: PUD_DIRECTOR,
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'general', party: null }],
      quote:
        'November 3, 2026 Election Day. County Clerk’s office open 7 am - 8 pm. Official dropsites open until 8 pm, for minimum of 8 hours.',
    },
  ],
  cases: [],
};
