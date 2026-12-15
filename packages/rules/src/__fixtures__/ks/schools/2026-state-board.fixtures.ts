// The 2026 State Board of Education filing deadline, from the Secretary of State's 2026 Primary
// Election Dates: noon on Monday, June 1. The odd-numbered positions were elected in 2026
// (K.S.A. 25-1906(b)).
import type { RulesFixture } from '../../../types.ts';
import { STATE_BOARD_DISTRICT_1 } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title: '2026 Primary Election Dates (Kansas Secretary of State)',
    url: 'https://sos.ks.gov/Pubs/Elections/2026-Primary-Election-Dates-2.pdf',
    retrievedOn: '2026-12-14',
    sha256: '331046b421a1b7ba928d4fe2a09b0a53628a78f932f78ea9834a78328d043106',
  },
  contests: [],
  cases: [
    {
      id: 'ks-2026-state-board-primary',
      office: STATE_BOARD_DISTRICT_1,
      contest: { date: '2026-08-04', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', closesOn: '2026-06-01', closesTime: '12:00' }],
      quote: 'June 1 12:00 p.m. deadline to file as a candidate.',
    },
  ],
};
