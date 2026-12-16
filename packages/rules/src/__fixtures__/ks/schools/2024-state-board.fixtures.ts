// The 2024 State Board of Education elections, from the Secretary of State's 2024 Election Dates:
// the August 6 primary and the November 5 general election. The even-numbered positions were
// elected in 2024 (K.S.A. 25-1906(b)).
import type { RulesFixture } from '../../../types.ts';
import { STATE_BOARD_DISTRICT_2 } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title: '2024 Election Dates (Kansas Secretary of State)',
    url: 'https://www.sos.ks.gov/Pubs/Elections/2024-Election-Dates.pdf',
    retrievedOn: '2026-12-14',
    sha256: '60a2c5a13c9d3c3a8f2d2e2873aa1dec90a4830265efc8152ce28f4a87766016',
  },
  contests: [
    {
      id: 'ks-2024-state-board-contests',
      office: STATE_BOARD_DISTRICT_2,
      year: 2024,
      expect: [
        { date: '2024-08-06', kind: 'primary', party: 'democratic' },
        { date: '2024-08-06', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: 'TUESDAY, AUGUST 6 PRIMARY ELECTION … TUESDAY, NOVEMBER 5 GENERAL ELECTION',
    },
  ],
  cases: [],
};
