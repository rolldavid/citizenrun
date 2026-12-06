// The 2026 county general election, as the Shelby County Election Commission publishes it on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { SHELBY_CIRCUIT_JUDGE } from './offices.ts';

const OFFICE = 'Offices on the ballot: Circuit Court Judge, Division 3';
const PETITIONS = 'First Day to Pick up Petitions Friday, January 9, 2026';
const QUALIFYING = 'Qualifying Deadline Tuesday, March 10, 2026, 12:00 Noon';
const WITHDRAWAL = 'Withdrawal Deadline Tuesday, March 17, 2026, 12:00 Noon';
const ELECTION = 'Election Day Thursday, August 6, 2026';

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title: 'Shelby County Election Commission, Key Dates and Offices to be Elected, August 6, 2026',
    url: 'https://www.electionsshelbytn.gov/wp-content/uploads/2026/05/Key-Dates-and-Offices-to-be-Elected-August-2026-UPDATED-5.11.26-inter.pdf',
    retrievedOn: '2026-12-04',
    sha256: '7774405d96e5fc9d7d2bb3158f08561e60ce741cc4c19bb597b1b0e258056af6',
  },
  contests: [],
  cases: [
    {
      // An unexpired term of one division, on the August 2026 county general ballot.
      id: 'tn-2026-general-shelby-circuit',
      office: SHELBY_CIRCUIT_JUDGE,
      contest: { date: '2026-08-06', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2026-03-10',
          closesTime: '12:00',
          petitionOpens: '2026-01-09',
          withdrawalDeadline: '2026-03-17',
        },
      ],
      quote: `${OFFICE} … ${PETITIONS} … ${QUALIFYING} … ${WITHDRAWAL} … ${ELECTION}`,
    },
  ],
};
