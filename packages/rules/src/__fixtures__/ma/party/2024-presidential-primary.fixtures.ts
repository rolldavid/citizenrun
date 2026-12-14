// The ward and town committees at the March 5, 2024 presidential primary, from the Secretary of
// the Commonwealth's calendar for ward and town committee candidates, on the Secretary's own page
// (the owner's saved copy of its web.archive.org capture of 3 September 2024).
import type { RulesFixture } from '../../../types.ts';
import { WARD_TOWN_COMMITTEE_MEMBER } from './offices.ts';

const PRIMARY = 'Presidential Primaries Tuesday, March 5, 2024';
const HOUR = 'All deadlines are at 5 p.m., unless otherwise noted.';
const REGISTRARS =
  'Deadline to submit nomination papers to local registrars Friday, November 10, 2023';
const SECRETARY =
  'Deadline to submit nomination papers to Elections Division Tuesday, November 21, 2023';

export const fixture: RulesFixture = {
  state: 'MA',
  source: {
    title:
      'Secretary of the Commonwealth, How to Run for Ward or Town Committee (2024 presidential primary; web.archive.org capture 20240903002217)',
    url: 'https://www.sec.state.ma.us/divisions/elections/getting-on-the-ballot/how-to-run-ward.htm',
    retrievedOn: '2026-12-08',
    sha256: '6fc290a8136e60fc1f59d4ad44af201a3ee8d2711b716a4f84a3b0e64c51ed8d',
  },
  contests: [
    {
      id: 'ma-2024-ward-town-committee-contests',
      office: WARD_TOWN_COMMITTEE_MEMBER,
      year: 2024,
      expect: [{ date: '2024-03-05', kind: 'primary', party: null }],
      quote:
        'The 2024 Massachusetts Presidential Primaries will be held on March 5, 2024. In addition to candidates for President of the United States, the ballots will also include the party offices of state committee and ward or town committee.',
    },
  ],
  cases: [
    {
      id: 'ma-2024-presidential-primary-wardTownCommittee',
      office: WARD_TOWN_COMMITTEE_MEMBER,
      contest: { date: '2024-03-05', kind: 'primary', party: null },
      expect: [
        {
          track: 'party_primary',
          opensOn: null,
          petitionOpens: null,
          petitionDue: '2023-11-10',
          closesOn: '2023-11-21',
          closesTime: '17:00',
        },
      ],
      quote: `${HOUR} … ${REGISTRARS} … ${SECRETARY} … ${PRIMARY}`,
    },
  ],
};
