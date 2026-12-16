// The 2027 board of education elections, from the State Election Board's 2027 Board of Education
// Candidate Filing Packet: the February primary and the April
// general election, and the December filing period at the county election board.
import type { RulesFixture } from '../../../types.ts';
import { BOARD_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'OK',
  source: {
    title: '2027 Board of Education Candidate Filing Packet (Oklahoma State Election Board)',
    url: 'https://oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives/2027-candidate-filing-archives/2027-board-education-candidate-filing-packet.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'eaa3d43ce64f5f8adcd3252151a607185747ee17158c45bd10040204be77c59a',
  },
  contests: [
    {
      id: 'ok-2027-board-contests',
      office: BOARD_MEMBER,
      year: 2027,
      expect: [
        { date: '2027-02-09', kind: 'primary', party: null },
        { date: '2027-04-06', kind: 'general', party: null },
      ],
      quote:
        'Board of Education Primary Election – February 9, 2027 Board of Education General Election – April 6, 2027',
    },
  ],
  cases: [
    {
      id: 'ok-2027-board',
      office: BOARD_MEMBER,
      contest: { date: '2027-02-09', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-12-07',
          closesOn: '2026-12-09',
          closesTime: '17:00',
          withdrawalDeadline: '2026-12-11',
        },
      ],
      quote:
        'Opens 8:00 A.M., December 7, 2026 Closes 5:00 P.M., December 9, 2026 … A candidate may withdraw by filing a written notice with the County Election Board Secretary before 5:00 P.M. on Friday following the close of the filing period.',
    },
  ],
};
