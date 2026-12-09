// The November 8, 2022 general election: soil and water conservation district commissioners, nominated by
// petition, from the State Election Commission's 2022 election calendar, dated October 21, 2022.
import type { RulesFixture } from '../../../types.ts';
import { GREENVILLE_COMMISSIONERS } from './offices.ts';

const ELECTED = 'November 8 General Election Day. Polls open 7:00 a.m. until 7:00 p.m.';
const PETITION =
  'July 15 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot.';
const CONTEST = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'SC',
  source: {
    title: 'South Carolina State Election Commission: 2022 Election Calendar, dated October 21, 2022',
    url: 'https://scvotes.gov/wp-content/uploads/2022/10/2022-Election-Calendar-scVOTES-2022-10-21.pdf',
    retrievedOn: '2026-12-08',
    sha256: '793d54f58ca8667b4bbe7820bbebe442b397774d2a79b9c67736a551551d3ec7',
  },
  contests: [
    {
      id: 'sc-2022-contests-greenvilleCommissioners',
      office: GREENVILLE_COMMISSIONERS,
      year: 2022,
      expect: [CONTEST],
      quote: ELECTED,
    },
  ],
  cases: [
    {
      id: 'sc-2022-general-greenvilleCommissioners-nonpartisan',
      office: GREENVILLE_COMMISSIONERS,
      contest: CONTEST,
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2022-07-15',
          closesTime: '12:00',
          petitionDue: '2022-07-15',
        },
      ],
      quote: PETITION,
    },
  ],
};
