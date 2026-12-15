// The county boards' 2026-04-07 spring election, as the Oneida County Clerk's Type A notice
// publishes the nomination paper window (Wis. Stat. 8.10(2)(a)). No date of the year moved.
import type { RulesFixture } from '../../../types.ts';
import { ONEIDA_SPRING_2026, springYear } from './calendars.ts';
import { BOARD_ONEIDA } from './offices.ts';

const ELECTION =
  'An election is to be held in the towns, villages, cities, wards, and election districts of Oneida County, State of Wisconsin, on Tuesday, April 7, 2026. … A County Supervisor for each county supervisory district, for a term of two (2) years … If a primary is necessary, the primary will be held on Tuesday, February 17, 2026.';
const PAPERS =
  'The first day to circulate nomination papers is December 1, 2025, and the final day for filing nomination papers is 5:00 p.m. on Tuesday, January 6, 2026. … Candidates for County Supervisor file with Oneida County Clerk';

export const fixture: RulesFixture = {
  state: 'WI',
  source: ONEIDA_SPRING_2026,
  contests: [
    {
      id: 'wi-2026-contests-board-oneida',
      office: BOARD_ONEIDA,
      year: 2026,
      expect: springYear('2026-04-07'),
      quote: ELECTION,
    },
  ],
  cases: [
    {
      id: 'wi-2026-spring-board-oneida',
      office: BOARD_ONEIDA,
      contest: { date: '2026-04-07', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          petitionOpens: '2025-12-01',
          closesOn: '2026-01-06',
          petitionDue: '2026-01-06',
          closesTime: '17:00',
        },
      ],
      quote: PAPERS,
    },
  ],
};
