// The November 5, 2024 general election: soil and water conservation district commissioners, nominated by
// petition, from the State Election Commission's 2024 election calendar, dated November 15, 2024.
import type { RulesFixture } from '../../../types.ts';
import { GREENVILLE_COMMISSIONERS } from './offices.ts';

const ELECTED = 'November 5 General Election Day. Polls open 7:00 a.m. until 7:00 p.m.';
const PETITION =
  'July 15 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot.';
const CONTEST = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'SC',
  source: {
    title: 'South Carolina State Election Commission: 2024 Election Calendar, dated November 15, 2024',
    url: 'https://scvotes.gov/wp-content/uploads/2024/11/2024-Election-Calendar-scVOTES-2024-11-15.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'ee0136d0e42fff988acbabaeaf9f8e670ffb04655319cc244384bf5c402895c2',
  },
  contests: [
    {
      id: 'sc-2024-contests-greenvilleCommissioners',
      office: GREENVILLE_COMMISSIONERS,
      year: 2024,
      expect: [CONTEST],
      quote: ELECTED,
    },
  ],
  cases: [
    {
      id: 'sc-2024-general-greenvilleCommissioners-nonpartisan',
      office: GREENVILLE_COMMISSIONERS,
      contest: CONTEST,
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2024-07-15',
          closesTime: '12:00',
          petitionDue: '2024-07-15',
        },
      ],
      quote: PETITION,
    },
  ],
};
