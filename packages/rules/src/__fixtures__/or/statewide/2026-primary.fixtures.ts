// The May 19, 2026 primary as the 2026 State Candidate Manual's filing tables publish it, with the
// incumbent's deadline seven days earlier (ORS 260.034, from January 1, 2026). The Governor, the
// Labor Commissioner and the Legislature were elected.
import type { RulesFixture } from '../../../types.ts';
import { MANUAL_2026 } from './calendars.ts';
import { GOVERNOR_YEAR, LABOR_COMMISSIONER, LEGISLATORS } from './offices.ts';

const PRIMARY = { date: '2026-05-19', kind: 'primary', party: 'democratic' } as const;
const PARTISAN =
  'First Day to File September 11, 2025 June 3, 2026 June 3, 2026 June 3, 2026 Last Day for Candidates to File (other than Elected Incumbents) March 10, 2026 August 25, 2026 August 25, 2026 August 25, 2026 Last Day for Elected Incumbent Candidates to File March 3, 2026 August 18, 2026 August 18, 2026 August 18, 2026 Last Day to Withdraw March 13, 2026 August 28, 2026 August 28, 2026 August 28, 2026';
const NONPARTISAN =
  'First Day to File September 11, 2025 June 3, 2026 Last Day for Candidates to File (other than Elected Incumbents) March 10, 2026 August 25, 2026 Last Day for Elected Incumbent Candidates to File March 3, 2026 August 18, 2026 Last Day to Withdraw March 13, 2026 August 28, 2026';

const OPENS = '2025-09-11';
const WITHDRAWAL = '2026-03-13';

export const fixture: RulesFixture = {
  state: 'OR',
  source: MANUAL_2026,
  contests: [],
  cases: [
    ...[...GOVERNOR_YEAR, ...LEGISLATORS].map(([name, office]) => ({
      id: `or-2026-primary-${name}-declaration`,
      office,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary' as const,
          opensOn: OPENS,
          closesOn: '2026-03-10',
          withdrawalDeadline: WITHDRAWAL,
        },
        {
          track: 'incumbent' as const,
          opensOn: OPENS,
          closesOn: '2026-03-03',
          withdrawalDeadline: WITHDRAWAL,
        },
      ],
      quote: PARTISAN,
    })),
    {
      id: 'or-2026-primary-labor-commissioner-declaration',
      office: LABOR_COMMISSIONER,
      contest: { date: '2026-05-19', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: OPENS,
          closesOn: '2026-03-10',
          withdrawalDeadline: WITHDRAWAL,
        },
        { track: 'incumbent', opensOn: OPENS, closesOn: '2026-03-03', withdrawalDeadline: WITHDRAWAL },
      ],
      quote: NONPARTISAN,
    },
  ],
};
