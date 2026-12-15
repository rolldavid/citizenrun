// The statutory municipal general election of 2021 in the State Election Board's municipal candidate
// filing packet, the archived copy of the 2021 packet (D-955; the original link answers 404): the election of April 6, the filing period from 8:00 a.m. on
// the first Monday in February to 5:00 p.m. on the Wednesday after, and the withdrawal by 5:00 p.m.
// on the Friday after the close (February 5).
import type { RulesFixture } from '../../../types.ts';
import { declarationCases, generalContests } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'OK',
  source: {
    title:
      'Oklahoma State Election Board, 2021 Municipal Candidate Filing Packet (web.archive.org capture 20210122213424)',
    url: 'https://oklahoma.gov/content/dam/ok/en/elections/candidate-filing-packets/2021-municipal-officer-candidate-filing-packet.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'f73ab27f505df60f2e41d633150067cd1fbe209455d9017d3b23ddce697a5adf',
  },
  contests: generalContests(
    2021,
    '2021-04-06',
    'Statutory Municipal General Election – April 6, 2021',
  ),
  cases: declarationCases(
    '2021-04-06',
    {
      opensOn: '2021-02-01',
      closesOn: '2021-02-03',
      closesTime: '17:00',
      withdrawalDeadline: '2021-02-05',
    },
    'FILING PERIOD Opens 8:00 A.M., February 1, 2021 Closes 5:00 P.M., February 3, 2021 7. A candidate may withdraw by filing a written notice with the County Election Board Secretary before 5:00 P.M. on Friday following the close of the filing period.',
  ),
};
