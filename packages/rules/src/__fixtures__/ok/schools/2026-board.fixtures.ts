// The 2026 board of education elections, from the State Election Board's 2026 Board of Education
// Candidate Filing Packet as the State Department of Education publishes it: the February primary and the April
// general election, and the December filing period at the county election board.
import type { RulesFixture } from '../../../types.ts';
import { BOARD_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'OK',
  source: {
    title: '2026 Board of Education Candidate Filing Packet (Oklahoma State Department of Education)',
    url: 'https://oklahoma.gov/content/dam/ok/en/osde/documents/services/school-governance/2026-education-board-candidate-filing-packet.pdf',
    retrievedOn: '2026-12-14',
    sha256: '469101f383ca25c3d39800d66fafa8214a1e5ca7cfda9777bdda294ba8c9c1f0',
  },
  contests: [
    {
      id: 'ok-2026-board-contests',
      office: BOARD_MEMBER,
      year: 2026,
      expect: [
        { date: '2026-02-10', kind: 'primary', party: null },
        { date: '2026-04-07', kind: 'general', party: null },
      ],
      quote:
        'Board of Education Primary Election – February 10, 2026 Board of Education General Election – April 7, 2026',
    },
  ],
  cases: [
    {
      id: 'ok-2026-board',
      office: BOARD_MEMBER,
      contest: { date: '2026-02-10', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2025-12-01',
          closesOn: '2025-12-03',
          closesTime: '17:00',
          withdrawalDeadline: '2025-12-05',
        },
      ],
      quote:
        'Opens 8:00 A.M., December 1, 2025 Closes 5:00 P.M., December 3, 2025 … A candidate may withdraw by filing a written notice with the County Election Board Secretary before 5:00 P.M. on Friday following the close of the filing period.',
    },
  ],
};
