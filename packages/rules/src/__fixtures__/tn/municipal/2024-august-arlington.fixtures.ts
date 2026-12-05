// The Town of Arlington's municipal election held with the regular August election of 2024, on the
// Shelby County Election Commission's key dates: the election of August 1 and the qualifying
// deadline of April 4 at noon, with the withdrawal deadline of April 11.
import type { RulesFixture } from '../../../types.ts';
import { municipalContests, petitionCases } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title: 'Shelby County Election Commission: Key Dates, August 1, 2024',
    url: 'https://www.electionsshelbytn.gov/wp-content/uploads/2025/09/Key-Dates-Aug-1-2024-w-logo-rev-02.02.24.pdf',
    retrievedOn: '2026-12-04',
    sha256: '64cfc5f3b1108fbe0720b28e1b5e0ec006e5fc489bca6b189e60f7cbcbd346e8',
  },
  contests: municipalContests(
    2024,
    '2024-08-01',
    ['arlingtonMayor', 'arlingtonAldermen'],
    'Election Day: Thursday, August 1, 2024',
  ),
  cases: petitionCases(
    2024,
    { election: '2024-08-01', deadline: '2024-04-04', withdrawal: '2024-04-11' },
    ['arlingtonMayor', 'arlingtonAldermen'],
    'Qualifying Deadline: Thursday, April 4, 2024 @ 12 NOON Withdrawal Deadline: Thursday, April 11, 2024 @ 12 NOON',
  ),
};
