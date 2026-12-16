// The 2024 board of education elections, from the State Election Board's 2024 Board of Education
// Candidate Filing Packet: the February primary and the April
// general election, and the December filing period at the county election board.
import type { RulesFixture } from '../../../types.ts';
import { BOARD_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'OK',
  source: {
    title: '2024 Board of Education Candidate Filing Packet (Oklahoma State Election Board)',
    url: 'https://oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives/candidate-filing-packets/2024-candidate-filing-packets/2024-board-of-education-filing-packet.pdf',
    retrievedOn: '2026-12-14',
    sha256: '3426cec7086ff00205de0b447e10008fa3288589709a94571346cdac0106952f',
  },
  contests: [
    {
      id: 'ok-2024-board-contests',
      office: BOARD_MEMBER,
      year: 2024,
      expect: [
        { date: '2024-02-13', kind: 'primary', party: null },
        { date: '2024-04-02', kind: 'general', party: null },
      ],
      quote:
        'Board of Education Primary Election – February 13, 2024 Board of Education General Election – April 2, 2024',
    },
  ],
  cases: [
    {
      id: 'ok-2024-board',
      office: BOARD_MEMBER,
      contest: { date: '2024-02-13', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2023-12-04',
          closesOn: '2023-12-06',
          closesTime: '17:00',
          withdrawalDeadline: '2023-12-08',
        },
      ],
      quote:
        'Opens 8:00 A.M., December 4, 2023 Closes 5:00 P.M., December 6, 2023 … A candidate may withdraw by filing a written notice with the County Election Board Secretary before 5:00 P.M. on Friday following the close of the filing period.',
    },
  ],
};
