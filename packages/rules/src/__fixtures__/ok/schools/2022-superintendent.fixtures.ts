// The State Superintendent of Public Instruction's 2022 filing, from the State Election Board's 2022
// filing packet for state offices: the April 13 to 15 filing period under 26 O.S. § 5-110 before
// Laws 2023, c. 329 (the second Wednesday of April), the withdrawal day and the June 28 primary.
// No source read lists the parties that held a 2022 primary, so the module gives no 2022 primary
// contest and the packet's dates are fixtured as cases only.
import type { RulesFixture } from '../../../types.ts';
import { SUPERINTENDENT } from './offices.ts';

const FILING =
  'Candidate Filing Period Wednesday, April 13, 8 A.M. – 5 P.M. Thursday, April 14, 8 A.M. – 5 P.M. Friday, April 15, 8 A.M. – 5 P.M.';

export const fixture: RulesFixture = {
  state: 'OK',
  source: {
    title: '2022 State of Oklahoma State, Legislative, Judicial, and District Attorney Candidate Filing Packet (Oklahoma State Election Board)',
    url: 'https://oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives/2022-candidate-filing-archives/2022-candidate-filing-packets/state-multi-2022.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'ae86435cdf8096a84fb206febdaa2f4f2cbee52610e7a2b288a5b4c04cd90b0a',
  },
  contests: [],
  cases: [
    {
      id: 'ok-2022-superintendent-primary',
      office: SUPERINTENDENT,
      contest: { date: '2022-06-28', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-04-13',
          closesOn: '2022-04-15',
          closesTime: '17:00',
          withdrawalDeadline: '2022-04-19',
        },
      ],
      quote: `${FILING} … Election Day Tuesday, June 28 … A candidate may withdraw from the Primary Election by filing a written notice with the Secretary of the State Election Board before 5 p.m. on the second business day following the close of the filing period – Tuesday, April 19, 2022.`,
    },
    {
      id: 'ok-2022-superintendent-independent',
      office: SUPERINTENDENT,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2022-04-13',
          closesOn: '2022-04-15',
          closesTime: '17:00',
        },
      ],
      quote: `${FILING} … General Election … Election Day Tuesday, November 8`,
    },
  ],
};
