// The statutory municipal general election of 2025 in the State Election Board's municipal candidate
// filing packet, as the Board publishes it: the election of April 1, the filing period from 8:00 a.m. on
// the first Monday in February to 5:00 p.m. on the Wednesday after, and the withdrawal by 5:00 p.m.
// on the Friday after the close (February 7).
import type { RulesFixture } from '../../../types.ts';
import { declarationCases, generalContests } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'OK',
  source: {
    title:
      'Oklahoma State Election Board, 2025 Municipal Candidate Filing Packet',
    url: 'https://oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives/candidate-filing-packets/2025-candidate-filing-packets/2025-municipal-candidate-filing-packet.pdf',
    retrievedOn: '2026-12-14',
    sha256: '3282ca33148f03e72afffce3a21be4f74b829df8484cc2700a2a3a62548f35f2',
  },
  contests: generalContests(
    2025,
    '2025-04-01',
    'Statutory Municipal General Election – April 1, 2025',
  ),
  cases: declarationCases(
    '2025-04-01',
    {
      opensOn: '2025-02-03',
      closesOn: '2025-02-05',
      closesTime: '17:00',
      withdrawalDeadline: '2025-02-07',
    },
    'FILING PERIOD Opens 8:00 A.M ., February 3, 2025 Closes 5:00 P.M ., February 5, 2025 8. A candidate may withdraw by filing a written notice with the County Election Board Secretary before 5:00 P.M . on Friday following the close of the filing period.',
  ),
};
