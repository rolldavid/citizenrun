// The county boards' 2022-04-05 spring election, as the Rusk County Clerk's Type A notice publishes
// the nomination paper window (Wis. Stat. 8.10(2)(a)). No date of the year moved.
import type { RulesFixture } from '../../../types.ts';
import { RUSK_SPRING_2022, springYear } from './calendars.ts';
import { BOARD_RUSK } from './offices.ts';

const ELECTION =
  'Tuesday, April 5, 2022. The following officers are to be elected: … A County Supervisor for each county supervisory district, for a term of two years … If a primary is necessary, the primary will be held on Tuesday, February 15, 2022.';
const PAPERS =
  'A County Supervisor for each county supervisory district, for a term of two years … The first day to circulate nomination papers is December 1, 2021, and the final day for filing nomination papers is 5:00 p.m. on Tuesday, January 4,2022.';

export const fixture: RulesFixture = {
  state: 'WI',
  source: RUSK_SPRING_2022,
  contests: [
    {
      id: 'wi-2022-contests-board-rusk',
      office: BOARD_RUSK,
      year: 2022,
      expect: springYear('2022-04-05'),
      quote: ELECTION,
    },
  ],
  cases: [
    {
      id: 'wi-2022-spring-board-rusk',
      office: BOARD_RUSK,
      contest: { date: '2022-04-05', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          petitionOpens: '2021-12-01',
          closesOn: '2022-01-04',
          petitionDue: '2022-01-04',
          closesTime: '17:00',
        },
      ],
      quote: PAPERS,
    },
  ],
};
