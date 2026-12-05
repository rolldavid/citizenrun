// The 2024 county general election, as the Shelby County Election Commission publishes it on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { SHELBY_CIRCUIT_JUDGE } from './offices.ts';

const OFFICES =
  'STATE PRIMARY / COUNTY GENERAL Thursday, August 1, 2024 All precincts in Shelby County are included. Offices to be Elected: Shelby County General Sessions Court Clerk';
const PETITIONS = 'First Day to Pick Up Petitions: Monday, February 5, 2024';
const QUALIFYING = 'Qualifying Deadline: Thursday, April 4, 2024 @ 12 NOON';
const WITHDRAWAL = 'Withdrawal Deadline: Thursday, April 11, 2024 @ 12 NOON';
const ELECTION = 'Election Day: Thursday, August 1, 2024';

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title: 'Shelby County Election Commission, Key Dates, August 1, 2024',
    url: 'https://www.electionsshelbytn.gov/wp-content/uploads/2025/09/Key-Dates-Aug-1-2024-w-logo-rev-02.02.24.pdf',
    retrievedOn: '2026-12-04',
    sha256: '64cfc5f3b1108fbe0720b28e1b5e0ec006e5fc489bca6b189e60f7cbcbd346e8',
  },
  contests: [
    {
      // The calendar lists no Shelby County court among the offices of the August 2024 ballot.
      id: 'tn-2024-shelby-circuit-contests',
      office: SHELBY_CIRCUIT_JUDGE,
      year: 2024,
      expect: [],
      quote: OFFICES,
    },
  ],
  cases: [
    {
      id: 'tn-2024-general-shelby-circuit',
      office: SHELBY_CIRCUIT_JUDGE,
      contest: { date: '2024-08-01', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2024-04-04',
          closesTime: '12:00',
          petitionOpens: '2024-02-05',
          withdrawalDeadline: '2024-04-11',
        },
      ],
      quote: `${PETITIONS} … ${QUALIFYING} … ${WITHDRAWAL} … ${ELECTION}`,
    },
  ],
};
