// The August 1, 2024 county general election in Shelby County: the sixtieth day before the qualifying deadline fell on Sunday, 4 February 2024, and petitions were issued from Monday.
import type { RulesFixture } from '../../../types.ts';
import { SHELBY_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title:
      'Shelby County Election Commission: State Primary / County General, Thursday, August 1, 2024, Key Dates',
    url: 'https://www.electionsshelbytn.gov/wp-content/uploads/2025/09/Key-Dates-Aug-1-2024-w-logo-rev-02.02.24.pdf',
    retrievedOn: '2026-12-04',
    sha256: '64cfc5f3b1108fbe0720b28e1b5e0ec006e5fc489bca6b189e60f7cbcbd346e8',
  },
  contests: [],
  cases: [
    {
      id: 'tn-2024-august-shelbyBoardOfEducation',
      office: SHELBY_BOARD,
      contest: { date: '2024-08-01', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2024-02-05',
          closesOn: '2024-04-04',
          closesTime: '12:00',
          withdrawalDeadline: '2024-04-11',
        },
      ],
      quote:
        'Shelby County School Board Divisions 2, 3, 4, 5, 7 … First Day to Pick Up Petitions: Monday, February 5, 2024 Qualifying Deadline: Thursday, April 4, 2024 @ 12 NOON Withdrawal Deadline: Thursday, April 11, 2024 @ 12 NOON … Election Day: Thursday, August 1, 2024',
    },
  ],
};
