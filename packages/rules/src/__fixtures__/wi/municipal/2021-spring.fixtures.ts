// The Wisconsin Elections Commission's Calendar of Election Events, November 2020 to January 2022:
// the April 6, 2021 spring election (papers from December 1, 2020, due January 5, 2021) and the
// January 4, 2022 deadline of the April 5, 2022 spring election. The calendar's December 2021 row
// names "the 2020 Spring Election", so the 2022 circulation day is not taken from it.
import type { RulesFixture } from '../../../types.ts';
import { circulation, deadline, oneCase, spring, springContest } from './offices.ts';

const ELECTION_2021 = 'Spring Primary – February 16, 2021 Spring Election – April 6, 2021';
const ELECTION_2022 =
  'sends Type A notice of the Spring Primary on February 15, 2022, and the Spring Election on April 5, 2022, to county clerks.';
const CIRCULATION_2021 =
  '1 First day for candidates to circulate nomination papers for the 2021 Spring Election. 8.05(3)(a), (4)(b), 8.10(2)(a) – December 1';
const DEADLINE_2021 =
  '5 Deadline (5:00 p.m.) for candidates to file nomination papers, declarations of candidacy, and campaign registration statements for the Spring Election with the filing officer. 8.05(3)(a), (4)(b), 8.10(2)(a), (5), 8.21– 1st Tuesday in January';
const DEADLINE_2022 =
  '4 Deadline (5:00 p.m.) for candidates to file nomination papers, declarations of candidacy, and campaign registration statements for the 2022 Spring Election with the filing officer. 8.05(3)(a), (4)(b), 8.10(2)(a), (5), 8.21– 1st Tuesday in January';

export const fixture: RulesFixture = {
  state: 'WI',
  source: {
    title: 'Wisconsin Elections Commission Calendar of Election Events November 2020 – January 2022',
    url: 'https://elections.wi.gov/sites/default/files/legacy/2020-11/2021%2520Calendar%2520of%2520Election%2520Events%2520%2528PDF%2529_0.pdf',
    retrievedOn: '2026-12-14',
    sha256: '1a5f5ffe2851edcb5fd8e56f0f09e42eec82190d7641648d02a8800de1556dac',
  },
  contests: [
    springContest('wi-2021-muni-city-spring', 'alderpersons', '2021-04-06', ELECTION_2021),
    springContest('wi-2021-muni-town-spring', 'town', '2021-04-06', ELECTION_2021),
    springContest('wi-2021-muni-village-spring', 'village', '2021-04-06', ELECTION_2021),
    springContest('wi-2022-muni-city-spring', 'alderpersons', '2022-04-05', ELECTION_2022),
  ],
  cases: [
    oneCase(
      'wi-2021-muni-papers-circulation',
      'alderpersons',
      spring('2021-04-06'),
      circulation('2020-12-01'),
      CIRCULATION_2021,
    ),
    oneCase(
      'wi-2021-muni-papers-deadline',
      'alderpersons',
      spring('2021-04-06'),
      deadline('2021-01-05'),
      DEADLINE_2021,
    ),
    oneCase(
      'wi-2022-muni-papers-deadline',
      'alderpersons',
      spring('2022-04-05'),
      deadline('2022-01-04'),
      DEADLINE_2022,
    ),
  ],
};
