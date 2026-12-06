// The August 6, 2026 county general election in Hamilton County: school board papers by the second Tuesday in March (Tenn. Code Ann. 2-5-101(a)(3) as P.A. 2024 ch. 822 left it).
import type { RulesFixture } from '../../../types.ts';
import { HAMILTON_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title: 'Hamilton County Election Commission: Key Dates for the 2026 Election Cycle',
    url: 'https://elect.hamiltontn.gov/Portals/12/Archives/2026/Key%20Dates%20for%20the%202026%20Election%20Cycle.pdf',
    retrievedOn: '2026-12-04',
    sha256: '7ef42b56d73a6ac9c1161962b282f4a40b2ffb3d15825846adadf8d221b8924f',
  },
  contests: [],
  cases: [
    {
      id: 'tn-2026-august-hamiltonBoardOfEducation',
      office: HAMILTON_BOARD,
      contest: { date: '2026-08-06', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-01-09',
          closesOn: '2026-03-10',
          closesTime: '12:00',
          withdrawalDeadline: '2026-03-17',
        },
      ],
      quote:
        'Thursday, August 6, 2026 State and Federal Primary and County General Election First Day to Pick Up Petitions Friday, January 9, 2026 (60 days prior to qualifying deadline) Qualifying Deadline Tuesday, March 10, 2026, 12:00 Noon (2nd Tuesday in March) Withdrawal Deadline Tuesday, March 17, 2026, 12:00 Noon',
    },
  ],
};
