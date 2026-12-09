// The November 3, 2026 general election: soil and water conservation district commissioners, nominated by
// petition, from the State Election Commission's 2026 election calendar, dated November 4, 2026.
import type { RulesFixture } from '../../../types.ts';
import { GREENVILLE_COMMISSIONERS } from './offices.ts';

const ELECTED = 'November 3 General Election Day. Polls open 7:00 a.m. until 7:00 p.m.';
const PETITION =
  'July 15 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot.';
const CONTEST = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'SC',
  source: {
    title: 'South Carolina State Election Commission: 2026 Election Calendar, dated November 4, 2026',
    url: 'https://scvotes.gov/wp-content/uploads/2026/11/2026-11-4-Election-Calendar-Draft-scVOTES_.pdf',
    retrievedOn: '2026-12-08',
    sha256: '6ae36bc7c1d02f4c0e9ec9dacf8c32d546204930b6a5119117adb6ddca3b4955',
  },
  contests: [
    {
      id: 'sc-2026-contests-greenvilleCommissioners',
      office: GREENVILLE_COMMISSIONERS,
      year: 2026,
      expect: [CONTEST],
      quote: ELECTED,
    },
  ],
  cases: [
    {
      id: 'sc-2026-general-greenvilleCommissioners-nonpartisan',
      office: GREENVILLE_COMMISSIONERS,
      contest: CONTEST,
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2026-07-15',
          closesTime: '12:00',
          petitionDue: '2026-07-15',
        },
      ],
      quote: PETITION,
    },
  ],
};
