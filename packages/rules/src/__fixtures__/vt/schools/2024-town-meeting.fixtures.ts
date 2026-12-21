// The Secretary of State's 2024 election timelines, as the Office presented them to the House
// Committee on Government Operations: Town Meeting Day of 5 March 2024 and the Australian ballot
// petition deadline of 29 January, the sixth Monday before it.
import type { RulesFixture } from '../../../types.ts';
import { AUSTRALIAN_DIRECTOR, FLOOR_DIRECTOR } from './offices.ts';

const ELECTION_DAY = 'Election Day: March 5, 2024 (Town Meeting Day)';

export const fixture: RulesFixture = {
  state: 'VT',
  source: {
    title:
      'Overview of Administration of Vermont Elections (Office of the Secretary of State, House Committee on Government Operations, 26 January 2023)',
    url: 'https://legislature.vermont.gov/Documents/2024/WorkGroups/House%20Government%20Operations/Office%20of%20Secretary%20of%20State/Elections/W~Will%20Senning~Overview%20of%20Administration%20of%20Vermont%20Elections~1-26-2023.pdf',
    retrievedOn: '2026-12-15',
    sha256: 'd673a83578cb7b30984e81d9b58d454ae453fdc04bcc23c448d05381c2be6de8',
  },
  contests: [
    {
      id: 'vt-2024-town-meeting-australianDirector-contests',
      office: AUSTRALIAN_DIRECTOR,
      year: 2024,
      expect: [{ date: '2024-03-05', kind: 'general', party: null }],
      quote: ELECTION_DAY,
    },
    {
      id: 'vt-2024-town-meeting-floorDirector-contests',
      office: FLOOR_DIRECTOR,
      year: 2024,
      expect: [{ date: '2024-03-05', kind: 'general', party: null }],
      quote: ELECTION_DAY,
    },
  ],
  cases: [
    {
      id: 'vt-2024-town-meeting-australianDirector',
      office: AUSTRALIAN_DIRECTOR,
      contest: { date: '2024-03-05', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2024-01-29', petitionDue: '2024-01-29' }],
      quote: 'Candidate petitions (6th Monday prior (Australian ballot only)): January 29, 2024',
    },
  ],
};
