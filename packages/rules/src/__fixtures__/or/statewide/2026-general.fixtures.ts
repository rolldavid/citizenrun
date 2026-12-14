// The November 3, 2026 general: the 2026 State Candidate Manual's window for minor-party and
// individual- or assembly-of-electors certificates of nomination, the incumbent's deadline seven
// days earlier (ORS 260.034) and the last day to withdraw.
import type { RulesFixture } from '../../../types.ts';
import { MANUAL_2026 } from './calendars.ts';
import { GOVERNOR_YEAR, LEGISLATORS } from './offices.ts';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const QUOTE =
  'First Day to File September 11, 2025 June 3, 2026 June 3, 2026 June 3, 2026 Last Day for Candidates to File (other than Elected Incumbents) March 10, 2026 August 25, 2026 August 25, 2026 August 25, 2026 Last Day for Elected Incumbent Candidates to File March 3, 2026 August 18, 2026 August 18, 2026 August 18, 2026 Last Day to Withdraw March 13, 2026 August 28, 2026 August 28, 2026 August 28, 2026';

export const fixture: RulesFixture = {
  state: 'OR',
  source: MANUAL_2026,
  contests: [],
  cases: [...GOVERNOR_YEAR, ...LEGISLATORS].map(([name, office]) => ({
    id: `or-2026-general-${name}-certificate`,
    office,
    contest: GENERAL,
    expect: [
      {
        track: 'independent' as const,
        opensOn: '2026-06-03',
        closesOn: '2026-08-25',
        petitionDue: '2026-08-25',
        withdrawalDeadline: '2026-08-28',
      },
      {
        track: 'incumbent' as const,
        opensOn: '2026-06-03',
        closesOn: '2026-08-18',
        petitionDue: '2026-08-18',
        withdrawalDeadline: '2026-08-28',
      },
    ],
    quote: QUOTE,
  })),
};
