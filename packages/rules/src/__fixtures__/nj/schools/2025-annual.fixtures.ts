// The 2025 annual school election, as the Division of Elections' 2025 Annual School Board Election
// Timeline publishes it.
import type { RulesFixture } from '../../../types.ts';
import { BOARD_OF_EDUCATION } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections, 2025 Annual School Board Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2025-chron-annual-school-board-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'd9aeddc5137d5008c606b2f11e529e00da126940cdc84efdf1739e4b98f91f0f',
  },
  contests: [
    {
      id: 'nj-2025-contests-boardOfEducation',
      office: BOARD_OF_EDUCATION,
      year: 2025,
      expect: [{ date: '2025-04-15', kind: 'general', party: null }],
      quote: 'April 15 Annual School Board Elections N.J.S.A. 19:60-1 (3rd Tuesday in April)',
    },
  ],
  cases: [
    {
      id: 'nj-2025-annual-boardOfEducation-nonpartisan',
      office: BOARD_OF_EDUCATION,
      contest: { date: '2025-04-15', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: 'not_set_by_law',
          closesOn: '2025-02-24',
          petitionDue: '2025-02-24',
          closesTime: '16:00',
          withdrawalDeadline: '2025-03-01',
        },
      ],
      quote:
        'February 24 by 4 p.m. Nomination Petition Filing Deadline for April Annual School Elections (before 4:00 p.m. of the 50th day preceding the election) … March 1 Deadline for Withdrawal of School Board Candidates (before 44th day preceding election)',
    },
  ],
};
