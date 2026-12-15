// The Wisconsin Elections Commission's Calendar of Election Events, November 2025 to January 2027,
// as the Town of Siren publishes it (the Commission's own copy was not found on its host): the
// April 7, 2026 spring election (papers from December 1, 2025, due January 6, 2026) and the papers
// of the April 6, 2027 spring election (from December 1, 2026, due January 5, 2027).
import type { RulesFixture } from '../../../types.ts';
import { circulation, deadline, oneCase, spring, springContest } from './offices.ts';

const ELECTION_2026 = 'Spring Election Tuesday, April 7, 2026';
const CIRCULATION_2026 =
  '1-Dec First day for candidates to circulate nomination papers for the 2026 Spring Election. 8.05(3)(a), (4)(b), 8.10(2)(a) – December 1';
const DEADLINE_2026 =
  '6-Jan Deadline (5:00 p.m.) for candidates to file nomination papers, declarations of candidacy, and campaign registration statements for the 2026 Spring Election with the filing officer. 8.05(3)(a), (4)(b), 8.10(2)(a), (5), 8.21– 1st Tuesday in January';
const CIRCULATION_2027 =
  '1-Dec First day for candidates to circulate nomination papers for the 2027 Spring Election. 8.05(3)(a), (4)(b), 8.10(2)(a) – December 1';
const DEADLINE_2027 =
  '5-Jan Deadline (5:00 p.m.) for candidates to file nomination papers, declarations of candidacy, and campaign registration statements for the 2027 Spring Election with the filing officer. 8.05(3)(a), (4)(b), 8.10(2)(a), (5), 8.21– 1st Tuesday in January';

export const fixture: RulesFixture = {
  state: 'WI',
  source: {
    title: 'Wisconsin Elections Commission Calendar of Election Events November 2025 - January 2027 (Town of Siren copy)',
    url: 'https://tn.siren.wi.gov/wp-content/uploads/2025/2026ElectionInfo.pdf',
    retrievedOn: '2026-12-14',
    sha256: '5b5747b6706bd0b518e313997b0e8b35081f8ec51856084c171ce3ca3ebcb53d',
  },
  contests: [springContest('wi-2026-muni-city-spring', 'alderpersons', '2026-04-07', ELECTION_2026)],
  cases: [
    oneCase(
      'wi-2026-muni-papers-circulation',
      'alderpersons',
      spring('2026-04-07'),
      circulation('2025-12-01'),
      CIRCULATION_2026,
    ),
    oneCase(
      'wi-2026-muni-papers-deadline',
      'alderpersons',
      spring('2026-04-07'),
      deadline('2026-01-06'),
      DEADLINE_2026,
    ),
    oneCase(
      'wi-2027-muni-papers-circulation',
      'alderpersons',
      spring('2027-04-06'),
      circulation('2026-12-01'),
      CIRCULATION_2027,
    ),
    oneCase(
      'wi-2027-muni-papers-deadline',
      'alderpersons',
      spring('2027-04-06'),
      deadline('2027-01-05'),
      DEADLINE_2027,
    ),
  ],
};
