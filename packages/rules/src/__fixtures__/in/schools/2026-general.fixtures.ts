// The 2026 school board petition window and withdrawal deadline, from the Election Division's 2026
// Indiana Candidate Guide (School Board Offices: Filing Requirements and Candidate Withdrawal).
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'IN',
  source: {
    title: 'Indiana Election Division: 2026 Indiana Candidate Guide',
    url: 'https://www.in.gov/dA/1eada35c3e/2026-Candidate-Guide.FINAL.pdf?language_id=1',
    retrievedOn: '2026-12-07',
    sha256: 'ca9f4cc2b1f58a916aed9246ae4a5e970bc7a40050b2fb39c26e927984a6ea24',
  },
  contests: [],
  cases: [
    {
      id: 'in-2026-school-board-petition',
      office: SCHOOL_BOARD,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-05-19',
          closesOn: '2026-06-18',
          closesTime: '12:00',
        },
      ],
      quote:
        'The first day for a candidate for a school board office to file a petition of nomination with the county election board is Tuesday, May 19, 2026, and the DEADLINE is 12:00 noon, prevailing local time, on Thursday, June 18, 2026.',
    },
    {
      id: 'in-2026-school-board-withdrawal',
      office: SCHOOL_BOARD,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', withdrawalDeadline: '2026-07-15' }],
      quote:
        'School board candidates may file a withdrawal of their candidacy not later than noon, Wednesday, July 15, 2026.',
    },
  ],
};
