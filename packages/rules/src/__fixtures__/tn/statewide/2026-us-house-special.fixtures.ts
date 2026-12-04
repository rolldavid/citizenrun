import type { RulesFixture } from '../../../types.ts';
import { US_REPRESENTATIVE } from './offices.ts';

// The Shelby County Election Commission's key dates for the August 2026 election: the special
// qualifying period the revised congressional districts opened.
const PAPERS =
  'First Day to Pick up Petitions Friday, January 9, 2026 Special Qualifying Deadline Friday, May 15, 2026, 12:00 Noon Qualifying Deadline Tuesday, March 10, 2026, 12:00 Noon';
const AUGUST = 'County General Election Federal and State Primary Thursday, August 6, 2026';

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title: 'Key Dates and Offices to be Elected, August 6, 2026',
    url: 'https://www.electionsshelbytn.gov/wp-content/uploads/2026/05/Key-Dates-and-Offices-to-be-Elected-August-2026-UPDATED-5.11.26-inter.pdf',
    retrievedOn: '2026-12-04',
    sha256: '7774405d96e5fc9d7d2bb3158f08561e60ce741cc4c19bb597b1b0e258056af6',
  },
  contests: [
    {
      id: 'tn-2026-us-house-contests',
      office: US_REPRESENTATIVE,
      year: 2026,
      expect: [
        { date: '2026-08-06', kind: 'primary', party: 'democratic' },
        { date: '2026-08-06', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: AUGUST,
    },
  ],
  cases: [
    {
      id: 'tn-2026-us-house-primary',
      office: US_REPRESENTATIVE,
      contest: { date: '2026-08-06', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2026-05-15',
          closesTime: '12:00',
          petitionOpens: null,
          withdrawalDeadline: null,
        },
      ],
      quote: PAPERS,
    },
  ],
};
