// The 2022 State Board of Education elections, from the Secretary of State's "How to Become a
// Candidate" (2022): the August 2 primary, the November 8 general election and the August 1
// independent filing deadline. The odd-numbered positions were elected in 2022 (K.S.A. 25-1906(b)).
// The guide's June 1 partisan deadline did not hold for the State Board of Education that year:
// its districts were drawn after May 10, so the deadline was June 10 (2022-state-board-deadline).
import type { RulesFixture } from '../../../types.ts';
import { STATE_BOARD_DISTRICT_1 } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title: 'How to Become a Candidate, 2022 (Kansas Secretary of State)',
    url: 'https://sos.ks.gov/Pubs/Elections/Guides/Become-Candidate.pdf',
    retrievedOn: '2026-12-14',
    sha256: '79b9e3ec41dec22811701b599fd73ce9a5c3ef7f5e263b5acdd8a4c7a160804a',
  },
  contests: [
    {
      id: 'ks-2022-state-board-contests',
      office: STATE_BOARD_DISTRICT_1,
      year: 2022,
      expect: [
        { date: '2022-08-02', kind: 'primary', party: 'democratic' },
        { date: '2022-08-02', kind: 'primary', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote:
        'TUESDAY, AUGUST 2 | Primary Election TUESDAY, NOVEMBER 8 | General Election … Democratic and Republican candidates must run in the primary election to secure their party’s nomination.',
    },
  ],
  cases: [
    {
      id: 'ks-2022-state-board-independent',
      office: STATE_BOARD_DISTRICT_1,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2022-08-01', closesTime: '12:00' }],
      quote: 'MONDAY, AUGUST 1 (12:00 p.m.) | Independent candidate filing deadline',
    },
  ],
};
