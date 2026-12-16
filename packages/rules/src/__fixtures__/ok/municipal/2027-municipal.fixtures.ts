// The statutory municipal general election of 2027 in the State Election Board's municipal candidate
// filing packet, as the Board publishes it: the election of April 6, the filing period from 8:00 a.m. on
// the first Monday in February to 5:00 p.m. on the Wednesday after, and the withdrawal by 5:00 p.m.
// on the Friday after the close (February 5).
import type { RulesFixture } from '../../../types.ts';
import { declarationCases, generalContests } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'OK',
  source: {
    title:
      'Oklahoma State Election Board, 2027 Municipal Candidate Filing Packet',
    url: 'https://oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives/candidate-filing-packets/2027-candidate-filing-packets/2027-municipal-candiate-filing-packet.pdf',
    retrievedOn: '2026-12-14',
    sha256: '4ecae665f9d2cccc3360743d04e559ccbff4e0eddd8bfb8cfd9d90f998913ecf',
  },
  contests: generalContests(
    2027,
    '2027-04-06',
    'Statutory Municipal General Election – April 6, 2027',
  ),
  cases: declarationCases(
    '2027-04-06',
    {
      opensOn: '2027-02-01',
      closesOn: '2027-02-03',
      closesTime: '17:00',
      withdrawalDeadline: '2027-02-05',
    },
    'FILING PERIOD Opens 8:00 A.M ., February 1, 2027 Closes 5:00 P.M ., February 3, 2027 8. A candidate may withdraw by filing a written notice with the County Election Board Secretary before 5:00 P.M . on Friday following the close of the filing period.',
  ),
};
