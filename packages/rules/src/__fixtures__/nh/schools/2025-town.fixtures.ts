// The Secretary of State's 2024-2025 Political Calendar (RSA 652:21), the same capture as the 2024
// fixture: the town election of 11 March 2025 and the filing period of 22 to 31 January for offices on
// the non-partisan ballot, which a school district electing on that day uses (RSA 671:19).
import type { RulesFixture } from '../../../types.ts';
import { SOURCE_2024_2025 } from './2024-town.fixtures.ts';
import { SCHOOL_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NH',
  source: SOURCE_2024_2025,
  contests: [
    {
      id: 'nh-2025-town-schoolBoard-contests',
      office: SCHOOL_BOARD,
      year: 2025,
      expect: [{ date: '2025-03-11', kind: 'general', party: null }],
      quote: 'TOWN ELECTION - March 11, 2025',
    },
  ],
  cases: [
    {
      id: 'nh-2025-town-schoolBoard',
      office: SCHOOL_BOARD,
      contest: { date: '2025-03-11', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2025-01-22',
          closesOn: '2025-01-31',
          closesTime: '17:00',
          withdrawalDeadline: '2025-01-31',
        },
      ],
      quote:
        'January 22 – January 31 Filing period for town office in town using non-partisan ballot system. Candidates filing on last day must file in person. Clerk to be available between 3:00 – 5:00 p.m. on last day. RSA 669:19, 652:20',
    },
  ],
};
