// The May 21, 2024 primary as the 2024 State Candidate Manual's filing table publishes it: the
// Secretary of State, the State Treasurer, the Attorney General and the Legislature were elected.
import type { RulesFixture } from '../../../types.ts';
import { MANUAL_2024 } from './calendars.ts';
import { EXECUTIVE_YEAR, LEGISLATORS } from './offices.ts';

const PRIMARY = { date: '2024-05-21', kind: 'primary', party: 'democratic' } as const;
const QUOTE =
  'First Day to File September 14, 2023 June 5, 2024 June 5, 2024 June 5, 2024 Last Day to File March 12, 2024 August 27, 2024 August 27, 2024 August 27, 2024 Last Day to Withdraw March 15, 2024 August 30, 2024 August 30, 2024 August 30, 2024';

export const fixture: RulesFixture = {
  state: 'OR',
  source: MANUAL_2024,
  contests: [],
  cases: [...EXECUTIVE_YEAR, ...LEGISLATORS].map(([name, office]) => ({
    id: `or-2024-primary-${name}-declaration`,
    office,
    contest: PRIMARY,
    expect: [
      {
        track: 'party_primary',
        opensOn: '2023-09-14',
        closesOn: '2024-03-12',
        withdrawalDeadline: '2024-03-15',
      },
    ],
    quote: QUOTE,
  })),
};
