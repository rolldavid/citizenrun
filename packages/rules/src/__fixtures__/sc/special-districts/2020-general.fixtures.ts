// The November 3, 2020 general election: soil and water conservation district commissioners, nominated by
// petition, from the State Election Commission's 2020 election calendar, dated September 21, 2020.
import type { RulesFixture } from '../../../types.ts';
import { GREENVILLE_COMMISSIONERS } from './offices.ts';

const ELECTED = 'November 3 General Election. Polls open 7:00 a.m. until 7:00 p.m.';
const PETITION =
  'July 15 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot.';
const CONTEST = { date: '2020-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'SC',
  source: {
    title: 'South Carolina State Election Commission: 2020 Election Calendar, dated September 21, 2020',
    url: 'https://scvotes.gov/wp-content/uploads/2022/07/2020-Election-Calendar-scVOTES-2020-09-21.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'b9397868d038dd50047438a869503c88b669693b6c5fd02cfade88817df0f55e',
  },
  contests: [
    {
      id: 'sc-2020-contests-greenvilleCommissioners',
      office: GREENVILLE_COMMISSIONERS,
      year: 2020,
      expect: [CONTEST],
      quote: ELECTED,
    },
  ],
  cases: [
    {
      id: 'sc-2020-general-greenvilleCommissioners-nonpartisan',
      office: GREENVILLE_COMMISSIONERS,
      contest: CONTEST,
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2020-07-15',
          closesTime: '12:00',
          petitionDue: '2020-07-15',
        },
      ],
      quote: PETITION,
    },
  ],
};
