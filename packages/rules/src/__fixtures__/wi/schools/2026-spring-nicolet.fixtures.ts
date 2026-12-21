// Nicolet Union High School District's notice of the 2026 spring election: the declaration of
// candidacy and campaign registration by 5 p.m. on the first Tuesday in January, and nomination
// papers, where required, from December 1.
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

const ELECTION =
  'An election is to be held in the School District of Nicolet Union High School, on Tuesday, April 7, 2026.';
const FILING =
  'A Campaign Registration Statement and a Declaration of Candidacy, must be filed no later than 5:00 p.m., on Tuesday, January 6, 2026, in the office of the school district clerk. If nomination papers are required, the first day to circulate nomination papers is December 1, 2025 and the final day for filing nomination papers is 5:00 p.m., on Tuesday, January 6, 2026 in the office of the school district clerk.';

export const fixture: RulesFixture = {
  state: 'WI',
  source: {
    title: 'Nicolet Union High School District: Elections',
    url: 'https://www.nicolet.k12.wi.us/o/nhs/page/elections',
    retrievedOn: '2026-12-14',
    sha256: '5de08fc876cf832506e9960fc44f2a5b53c6b1fa31227e7847c7c2813e18570b',
  },
  contests: [
    {
      id: 'wi-2026-school-spring-nicolet',
      office: SCHOOL_BOARD,
      year: 2026,
      expect: [{ date: '2026-04-07', kind: 'general', party: null }],
      quote: ELECTION,
    },
  ],
  cases: [
    {
      id: 'wi-2026-school-declaration-nicolet',
      office: SCHOOL_BOARD,
      contest: { date: '2026-04-07', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          // The notice gives the conditional window without establishing that it applies here.
          petitionOpens: null,
          petitionDue: null,
          closesOn: '2026-01-06',
          closesTime: '17:00',
        },
      ],
      quote: FILING,
    },
  ],
};
