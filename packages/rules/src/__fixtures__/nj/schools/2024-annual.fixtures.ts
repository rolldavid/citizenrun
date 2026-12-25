// The 2024 annual school election, as the Division of Elections' 2024 Annual School Board Election
// Timeline publishes it. Its withdrawal date (March 4, a Monday, where the statute's day before the
// 44th day is Saturday, March 2) is the earlier practice the newer timelines no longer follow
// (D-962), so the case states no withdrawal date.
import type { RulesFixture } from '../../../types.ts';
import { BOARD_OF_EDUCATION } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections, 2024 Annual School Board Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2024-chron-annual-school-board-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'fb50f170ba2330237d53ab5637eb1d5e61c49a5f6a45acdd35203e5743e5c4dd',
  },
  contests: [
    {
      id: 'nj-2024-contests-boardOfEducation',
      office: BOARD_OF_EDUCATION,
      year: 2024,
      expect: [{ date: '2024-04-16', kind: 'general', party: null }],
      quote: 'April 16 Annual School Board Elections N.J.S.A. 19:60-1 (3rd Tuesday in April)',
    },
  ],
  cases: [
    {
      id: 'nj-2024-annual-boardOfEducation-nonpartisan',
      office: BOARD_OF_EDUCATION,
      contest: { date: '2024-04-16', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: 'not_set_by_law',
          closesOn: '2024-02-26',
          petitionDue: '2024-02-26',
          closesTime: '16:00',
        },
      ],
      quote:
        'February 26 – 4 p.m. Nomination Petition Filing Deadline for April Annual School Elections (before 4:00 p.m. of the 50th day preceding the election)',
    },
  ],
};
