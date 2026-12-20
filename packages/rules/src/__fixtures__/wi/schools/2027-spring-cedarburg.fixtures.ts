// The School District of Cedarburg's notice of the 2027 spring election, published in 2026: the
// declaration of candidacy and campaign registration, and the nomination papers the district
// requires, by 5 p.m. on the first Tuesday in January.
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

const CEDARBURG = { ...SCHOOL_BOARD, districtKey: 'tiger:unsd:5502460' };
const ELECTION =
  'An election is to be held in the School District of Cedarburg on Tuesday, April 6, 2027.';
const FILING =
  'A Campaign Registration Statement and a Declaration of Candidacy must be filed no later than 5:00 p.m. on Tuesday, January 5, 2027, in the office of the school district clerk. Nomination papers are required. The first day to circulate nomination papers is December 1, 2026, and the final day for filing nomination papers is 5:00 p.m. on Tuesday, January 5, 2027, in the office of the school district clerk.';

export const fixture: RulesFixture = {
  state: 'WI',
  source: {
    title: 'School District of Cedarburg: School Board Election',
    url: 'https://cedarburg.k12.wi.us/school-board/school-board-election.cfm',
    retrievedOn: '2026-12-14',
    sha256: 'b4f6a5daa1ec923382d2be39e3da06af3e0311c5b36c8ea0b52d7894e91146fd',
  },
  contests: [
    {
      id: 'wi-2027-school-spring-cedarburg',
      office: CEDARBURG,
      year: 2027,
      expect: [{ date: '2027-04-06', kind: 'general', party: null }],
      quote: ELECTION,
    },
  ],
  cases: [
    {
      id: 'wi-2027-school-declaration-cedarburg',
      office: CEDARBURG,
      contest: { date: '2027-04-06', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          petitionOpens: '2026-12-01',
          petitionDue: '2027-01-05',
          closesOn: '2027-01-05',
          closesTime: '17:00',
        },
      ],
      quote: FILING,
    },
  ],
};
