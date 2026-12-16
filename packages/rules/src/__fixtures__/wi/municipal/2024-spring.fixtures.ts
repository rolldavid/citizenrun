// The Wisconsin Elections Commission's 2024 Calendar of Election Events (revised November 9, 2023),
// November 2023 to January 2025: the April 2, 2024 spring election (papers from December 1, 2023,
// due January 2, 2024) and the papers of the April 1, 2025 spring election (from December 1, 2024,
// due January 7, 2025).
import type { RulesFixture } from '../../../types.ts';
import { circulation, deadline, oneCase, spring, springContest } from './offices.ts';

const ELECTION_2024 = 'Pres Pref Primary & Spring Elec - Tuesday, April 2, 2024';
const CIRCULATION_2024 =
  '1-Dec First day for candidates to circulate nomination papers for the 2024 Spring Election. 8.05(3)(a), (4)(b), 8.10(2)(a) – December 1';
const DEADLINE_2024 =
  '2-Jan Deadline (5:00 p.m.) for candidates to file nomination papers, declarations of candidacy, and campaign registration statements for the 2024 Presidential Preference Primary and Spring Election with the filing officer. 8.05(3)(a), (4)(b), 8.10(2)(a), (5), 8.21– 1st Tuesday in January';
const CIRCULATION_2025 =
  '1-Dec First day for candidates to circulate nomination papers for the 2025 Spring Election. 8.05(3)(a), (4)(b), 8.10(2)(a) – December 1';
const DEADLINE_2025 =
  '7-Jan Deadline (5:00 p.m.) for candidates to file nomination papers, declarations of candidacy, and campaign registration statements for the 2025 Spring Election with the filing officer. 8.05(3)(a), (4)(b), 8.10(2)(a), (5), 8.21– 1st Tuesday in January';

export const fixture: RulesFixture = {
  state: 'WI',
  source: {
    title: 'Wisconsin Elections Commission 2024 Calendar of Election Events (revised November 9, 2023)',
    url: 'https://elections.wi.gov/sites/default/files/documents/Wisconsin%20Elections%20Commission%202024%20Calendar%20of%20Election%20Events%20%28Rvsd%20Nov9.2023%29.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'c9a4eb2b439dc87b45844eb29350961ae7a1416d8d7c9298865b7ca04fcd2870',
  },
  contests: [springContest('wi-2024-muni-city-spring', 'alderpersons', '2024-04-02', ELECTION_2024)],
  cases: [
    oneCase(
      'wi-2024-muni-papers-circulation',
      'alderpersons',
      spring('2024-04-02'),
      circulation('2023-12-01'),
      CIRCULATION_2024,
    ),
    oneCase(
      'wi-2024-muni-papers-deadline',
      'alderpersons',
      spring('2024-04-02'),
      deadline('2024-01-02'),
      DEADLINE_2024,
    ),
    oneCase(
      'wi-2025-muni-papers-circulation',
      'alderpersons',
      spring('2025-04-01'),
      circulation('2024-12-01'),
      CIRCULATION_2025,
    ),
    oneCase(
      'wi-2025-muni-papers-deadline',
      'alderpersons',
      spring('2025-04-01'),
      deadline('2025-01-07'),
      DEADLINE_2025,
    ),
  ],
};
