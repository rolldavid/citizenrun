// The Wisconsin Elections Commission's Election Events Calendar, November 2024 to January 2026:
// the April 1, 2025 spring election, whose nomination papers circulated from December 1, 2024 and
// were due January 7, 2025.
import type { RulesFixture } from '../../../types.ts';
import { circulation, deadline, oneCase, spring, springContest } from './offices.ts';

const ELECTION = 'Spring Election, Tuesday, April 1, 2025';
const CIRCULATION =
  '12/1/2024 First day for candidates to circulate nomination papers for the 2025 Spring Election. 8.05(3)(a), (4)(b), 8.10(2)(a) – December 1';
const DEADLINE =
  '1/7/2025 Deadline (5:00 p.m.) for candidates to file nomination papers, declarations of candidacy, and campaign registration statements for the 2025 Spring Election with the filing officer. 8.05(3)(a), (4)(b), 8.10(2)(a), (5), 8.21 – 1st Tuesday in January';

export const fixture: RulesFixture = {
  state: 'WI',
  source: {
    title: 'Wisconsin Elections Commission Election Events Calendar November 2024 — January 2026',
    url: 'https://elections.wi.gov/sites/default/files/documents/2025%20Wisconsin%20Elections%20Calendar%20Portrait_0.pdf',
    retrievedOn: '2026-12-14',
    sha256: '3706dc177588a9cadfa8e16a831ec14761ee5d6667bf80d02d0d68e1f7517005',
  },
  contests: [
    springContest('wi-2025-muni-city-spring', 'alderpersons', '2025-04-01', ELECTION),
    springContest('wi-2025-muni-town-spring', 'town', '2025-04-01', ELECTION),
    springContest('wi-2025-muni-village-spring', 'village', '2025-04-01', ELECTION),
  ],
  cases: [
    oneCase(
      'wi-2025-muni-papers-circulation-calendar-2025',
      'alderpersons',
      spring('2025-04-01'),
      circulation('2024-12-01'),
      CIRCULATION,
    ),
    oneCase(
      'wi-2025-muni-papers-deadline-calendar-2025',
      'alderpersons',
      spring('2025-04-01'),
      deadline('2025-01-07'),
      DEADLINE,
    ),
  ],
};
