// 2026: a state primary and a state election, and no presidential primary, so no ward or town
// committee is elected (the Town of Uxbridge's 2026 election calendar).
import type { RulesFixture } from '../../../types.ts';
import { WARD_TOWN_COMMITTEE_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MA',
  source: {
    title: 'Town of Uxbridge, Town Clerk, 2026 Election/Town Meeting Calendar',
    url: 'https://www.uxbridge-ma.gov/DocumentCenter/View/5382/2026-Election-Calendar',
    retrievedOn: '2026-12-07',
    sha256: '088b4dad6292384264058cf56ba7041321ba407d149d9eda16e8608dada1810c',
  },
  contests: [
    {
      id: 'ma-2026-ward-town-committee-contests',
      office: WARD_TOWN_COMMITTEE_MEMBER,
      year: 2026,
      expect: [],
      quote:
        'Tuesday, May 19, 2026, Annual Town Election Day … Tuesday, September 1, 2026, State Primary Election Day … Tuesday, November 3, 2026 State Election Day',
    },
  ],
  cases: [],
};
