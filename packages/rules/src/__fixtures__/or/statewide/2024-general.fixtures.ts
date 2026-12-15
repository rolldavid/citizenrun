// The November 5, 2024 general: the 2024 State Candidate Manual's window for minor-party and
// individual- or assembly-of-electors certificates of nomination, and their last day to withdraw.
import type { RulesFixture } from '../../../types.ts';
import { MANUAL_2024 } from './calendars.ts';
import { EXECUTIVE_YEAR, LEGISLATORS } from './offices.ts';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
const QUOTE =
  'First Day to File September 14, 2023 June 5, 2024 June 5, 2024 June 5, 2024 Last Day to File March 12, 2024 August 27, 2024 August 27, 2024 August 27, 2024 Last Day to Withdraw March 15, 2024 August 30, 2024 August 30, 2024 August 30, 2024';

export const fixture: RulesFixture = {
  state: 'OR',
  source: MANUAL_2024,
  contests: [],
  cases: [...EXECUTIVE_YEAR, ...LEGISLATORS].map(([name, office]) => ({
    id: `or-2024-general-${name}-certificate`,
    office,
    contest: GENERAL,
    expect: [
      {
        track: 'independent',
        opensOn: '2024-06-05',
        closesOn: '2024-08-27',
        petitionDue: '2024-08-27',
        withdrawalDeadline: '2024-08-30',
      },
    ],
    quote: QUOTE,
  })),
};
