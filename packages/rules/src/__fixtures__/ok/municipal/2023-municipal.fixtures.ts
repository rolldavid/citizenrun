// The statutory municipal general election of 2023 in the State Election Board's municipal candidate
// filing packet, the archived copy of the 2023 packet (D-955; the original link answers 404): the election of April 4, the filing period from 8:00 a.m. on
// the first Monday in February to 5:00 p.m. on the Wednesday after, and the withdrawal by 5:00 p.m.
// on the Friday after the close (February 10).
import type { RulesFixture } from '../../../types.ts';
import { declarationCases, generalContests } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'OK',
  source: {
    title:
      'Oklahoma State Election Board, 2023 Municipal Candidate Filing Packet (web.archive.org capture 20221007162830)',
    url: 'https://oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives/candidate-filing-packets/2023-candidate-filing-packets/municipal-candidate-filing-packet-2023.pdf',
    retrievedOn: '2026-12-14',
    sha256: '5337c8c9efd286fba244c2023ad8465e0d7fce6b3f96497272588a780977355e',
  },
  contests: generalContests(
    2023,
    '2023-04-04',
    'Statutory Municipal General Election – April 4, 2023',
  ),
  cases: declarationCases(
    '2023-04-04',
    {
      opensOn: '2023-02-06',
      closesOn: '2023-02-08',
      closesTime: '17:00',
      withdrawalDeadline: '2023-02-10',
    },
    'FILING PERIOD Opens 8:00 A.M., February 6, 2023 Closes 5:00 P.M., February 8, 2023 7. A candidate may withdraw by filing a written notice with the County Election Board Secretary before 5:00 P.M. on Friday following the close of the filing period.',
  ),
};
