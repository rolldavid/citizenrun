// The 2026 annual school election, as the Division of Elections' 2026 Annual School Board Election
// Timeline publishes it.
import type { RulesFixture } from '../../../types.ts';
import { BOARD_OF_EDUCATION } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections, 2026 Annual School Board Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2026-chron-annual-school-board-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'f41aa2c2a97c7f2451dfc72cb13887763dbf83546a11c608d1fc8ab34e14187c',
  },
  contests: [
    {
      id: 'nj-2026-contests-boardOfEducation',
      office: BOARD_OF_EDUCATION,
      year: 2026,
      expect: [{ date: '2026-04-21', kind: 'general', party: null }],
      quote: 'April 21 Annual School Board Elections N.J.S.A. 19:60-1 (3rd Tuesday in April)',
    },
  ],
  cases: [
    {
      id: 'nj-2026-annual-boardOfEducation-nonpartisan',
      office: BOARD_OF_EDUCATION,
      contest: { date: '2026-04-21', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: 'not_set_by_law',
          closesOn: '2026-03-02',
          petitionDue: '2026-03-02',
          closesTime: '16:00',
          withdrawalDeadline: '2026-03-07',
        },
      ],
      quote:
        'March 2 by 4 p.m. Nomination Petition Filing Deadline for April Annual School Elections (before 4:00 p.m. of the 50th day preceding the election) … March 7 Deadline for Withdrawal of School Board Candidates (before 44th day preceding election)',
    },
  ],
};
