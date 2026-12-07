// The 2024 school board petition window and withdrawal deadline, from the Election Division's 2024
// Indiana Candidate Guide (School Board Offices: Filing Requirements and Candidate Withdrawal).
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'IN',
  source: {
    title: 'Indiana Election Division: 2024 Indiana Candidate Guide',
    url: 'https://www.in.gov/sos/elections/files/2024-Candidate-Guide.FINAL.pdf',
    retrievedOn: '2026-12-07',
    sha256: '6bcfb055a99099a0c3299ac87a93c5278dae0ab3a9634f7c2c424b5148eb25da',
  },
  contests: [],
  cases: [
    {
      id: 'in-2024-school-board-petition',
      office: SCHOOL_BOARD,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2024-05-21',
          closesOn: '2024-06-20',
          closesTime: '12:00',
        },
      ],
      quote:
        'The first day for a candidate for a school board office to file a petition of nomination with the county election board is Tuesday, May 21, 2024, and the DEADLINE is 12:00 noon, prevailing local time, on Thursday, June 20, 2024.',
    },
    {
      id: 'in-2024-school-board-withdrawal',
      office: SCHOOL_BOARD,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', withdrawalDeadline: '2024-07-15' }],
      quote:
        'School board candidates may file a withdrawal of their candidacy not later than noon, Monday, July 15, 2024.',
    },
  ],
};
