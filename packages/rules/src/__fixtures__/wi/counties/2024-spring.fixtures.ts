// The county boards' 2024-04-02 spring election, as the Rusk County Clerk's Type A notice publishes
// the nomination paper window (Wis. Stat. 8.10(2)(a)). No date of the year moved.
import type { RulesFixture } from '../../../types.ts';
import { RUSK_SPRING_2024, springYear } from './calendars.ts';
import { BOARD_RUSK } from './offices.ts';

const ELECTION =
  'NOTICE IS HEREBY GIVEN that an election is to be held in the towns, villages, cities and wards of the County of Rusk, State of Wisconsin on Tuesday, April 2, 2024. … A County Supervisor for each county supervisory district, for a term of two (2) years … If a primary is necessary, the primary will be held on Tuesday, February 20, 2024.';
const PAPERS =
  'A County Supervisor for each county supervisory district, for a term of two (2) years … The first day to circulate nomination papers is December 1, 2023, and the final day for filing nomination papers is 5:00 p.m. on Tuesday, January 2, 2024.';

export const fixture: RulesFixture = {
  state: 'WI',
  source: RUSK_SPRING_2024,
  contests: [
    {
      id: 'wi-2024-contests-board-rusk',
      office: BOARD_RUSK,
      year: 2024,
      expect: springYear('2024-04-02'),
      quote: ELECTION,
    },
  ],
  cases: [
    {
      id: 'wi-2024-spring-board-rusk',
      office: BOARD_RUSK,
      contest: { date: '2024-04-02', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          petitionOpens: '2023-12-01',
          closesOn: '2024-01-02',
          petitionDue: '2024-01-02',
          closesTime: '17:00',
        },
      ],
      quote: PAPERS,
    },
  ],
};
