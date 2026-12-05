// The August 6, 2026 county general election in Shelby County: every division of the Memphis Shelby County School Board on the ballot.
import type { RulesFixture } from '../../../types.ts';
import { SHELBY_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title:
      'Shelby County Election Commission: Key Dates and Offices to be Elected, County General Election, Thursday, August 6, 2026',
    url: 'https://www.electionsshelbytn.gov/wp-content/uploads/2026/05/Key-Dates-and-Offices-to-be-Elected-August-2026-UPDATED-5.11.26-inter.pdf',
    retrievedOn: '2026-12-04',
    sha256: '7774405d96e5fc9d7d2bb3158f08561e60ce741cc4c19bb597b1b0e258056af6',
  },
  contests: [
    {
      id: 'tn-2026-august-shelbyBoardOfEducation-contests',
      office: SHELBY_BOARD,
      year: 2026,
      expect: [{ date: '2026-08-06', kind: 'general', party: null }],
      quote:
        'Memphis Shelby County School Board, Division 1 … Memphis Shelby County School Board, Division 9 … County General Election Federal and State Primary Thursday, August 6, 2026',
    },
  ],
  cases: [],
};
