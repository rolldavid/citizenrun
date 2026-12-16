// The 2025 board of education elections, from the State Election Board's 2025 Board of Education
// Candidate Filing Packet: the February primary and the April
// general election, and the December filing period at the county election board.
import type { RulesFixture } from '../../../types.ts';
import { BOARD_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'OK',
  source: {
    title: '2025 Board of Education Candidate Filing Packet (Oklahoma State Election Board)',
    url: 'https://oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives/candidate-filing-packets/2025-candidate-filing-packets/2025-board-of-education-filing-packet.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'fb2cb2da198a99f8dd8b817fa7d9f9d84567180d139faa5707aca7b0e51658c7',
  },
  contests: [
    {
      id: 'ok-2025-board-contests',
      office: BOARD_MEMBER,
      year: 2025,
      expect: [
        { date: '2025-02-11', kind: 'primary', party: null },
        { date: '2025-04-01', kind: 'general', party: null },
      ],
      quote:
        'Board of Education Primary Election – February 11, 2025 Board of Education General Election – April 1, 2025',
    },
  ],
  cases: [
    {
      id: 'ok-2025-board',
      office: BOARD_MEMBER,
      contest: { date: '2025-02-11', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2024-12-02',
          closesOn: '2024-12-04',
          closesTime: '17:00',
          withdrawalDeadline: '2024-12-06',
        },
      ],
      quote:
        'Opens 8:00 A.M., December 2, 2024 Closes 5:00 P.M., December 4, 2024 … A candidate may withdraw by filing a written notice with the County Election Board Secretary before 5:00 P.M. on Friday following the close of the filing period.',
    },
  ],
};
