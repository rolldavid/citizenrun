// The Office of Public Instruction's School Election Calendar 2025 (updated July 2024), as the
// Beaverhead County election office publishes it: the 6 May 2025 regular school election.
import type { RulesFixture } from '../../../types.ts';
import { TRUSTEE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title: 'School Election Calendar 2025 (Office of Public Instruction, updated July 2024)',
    url: 'https://beaverheadcountymt.gov/wp-content/uploads/2025/03/OPI-School-District-Election-Calendar-2025.pdf',
    retrievedOn: '2026-12-07',
    sha256: '37eb6e7bc5fb546ae84ce07a747519804458a02578b78da6272237428bacdf56',
  },
  contests: [
    {
      id: 'mt-2025-school-trustee',
      office: TRUSTEE,
      year: 2025,
      expect: [{ date: '2025-05-06', kind: 'general', party: null }],
      quote: 'Election Day Tuesday, May 6 ELECTION DAY.',
    },
  ],
  cases: [
    {
      id: 'mt-2025-school-trustee-filing',
      office: TRUSTEE,
      contest: { date: '2025-05-06', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2024-12-12',
          closesOn: '2025-03-27',
          withdrawalDeadline: '2025-04-03',
        },
        { track: 'write_in', closesOn: '2025-04-03', closesTime: '17:00' },
      ],
      quote:
        'No earlier than 145 days, or later than 40 days before Thursday, December 12 through Thursday, March 27 Trustee candidates file for election. Not later than 5pm the day before ballot certification Thursday, April 3 (by 5 p.m.) Last day trustee candidates may withdraw from the election. Not later than 5pm the day before ballot certification Thursday, April 3 (by 5 p.m.) Deadline for write-in candidate for a trustee position on a school board to file Declaration of Intent',
    },
  ],
};
