// The May 19, 2026 primary as the Secretary of State's 2026 calendar publishes it: the filing
// period from 8 a.m. on Monday, February 23 (the thirteenth Monday before the primary) to 5 p.m. on
// Friday, February 27 (the twelfth Friday), and the write-in and withdrawal deadlines of Friday,
// March 6 (the eleventh Friday), under Ch. 113, L. 2025.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { EXECUTIVES, LEGISLATORS } from './offices.ts';

const PRIMARY = { date: '2026-05-19', kind: 'primary', party: 'constitution' } as const;
const WINDOW =
  'FEB. 23 – 27 Candidate Filing Period for Federal, State, Legislative, and Judicial Offices: Candidates may file declarations of candidacy with the Secretary of State beginning at 8 a.m. on Monday and must be filed by no later than 5:00 p.m. on the last day of the filing period.';
const WRITE_IN =
  'MAR. 6 Write-In Candidate Filing Deadline for Federal, State, and Legislative Offices: Deadline for write-in candidates to file a declaration of intent with the Secretary of State.';
const WITHDRAWAL =
  'MAR. 6 Withdrawal Deadline for Federal, State, and Legislative Offices: Last day to withdraw from the primary election.';

const OFFICES = [...EXECUTIVES, ...LEGISLATORS];

export const fixture: RulesFixture = {
  state: 'ID',
  source: CALENDAR_2026,
  contests: [],
  cases: [
    ...OFFICES.map(([name, office]) => ({
      id: `id-2026-primary-${name}-declaration`,
      office,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary' as const,
          opensOn: '2026-02-23',
          closesOn: '2026-02-27',
          closesTime: '17:00',
        },
      ],
      quote: WINDOW,
    })),
    ...OFFICES.map(([name, office]) => ({
      id: `id-2026-primary-${name}-write-in`,
      office,
      contest: PRIMARY,
      expect: [{ track: 'write_in' as const, closesOn: '2026-03-06', closesTime: '17:00' }],
      quote: WRITE_IN,
    })),
    ...OFFICES.map(([name, office]) => ({
      id: `id-2026-primary-${name}-withdrawal`,
      office,
      contest: PRIMARY,
      expect: [{ track: 'party_primary' as const, withdrawalDeadline: '2026-03-06' }],
      quote: WITHDRAWAL,
    })),
  ],
};
