// The 2027 annual school election, as the Division of Elections' 2027 Annual School Board Election
// Timeline (issued December 4, 2026) publishes it.
import type { RulesFixture } from '../../../types.ts';
import { BOARD_OF_EDUCATION } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections, 2027 Annual School Board Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2027-chron-annual-school-board-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: '28e9bea535c007199e11454806e10f7825cba4acbf17e4b726c2d9b7d50bc0c9',
  },
  contests: [
    {
      id: 'nj-2027-contests-boardOfEducation',
      office: BOARD_OF_EDUCATION,
      year: 2027,
      expect: [{ date: '2027-04-20', kind: 'general', party: null }],
      quote: 'April 20 Annual School Board Elections (3rd Tuesday in April) N.J.S.A. 19:60-1(a)',
    },
  ],
  cases: [
    {
      id: 'nj-2027-annual-boardOfEducation-nonpartisan',
      office: BOARD_OF_EDUCATION,
      contest: { date: '2027-04-20', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: 'not_set_by_law',
          closesOn: '2027-03-01',
          petitionDue: '2027-03-01',
          closesTime: '16:00',
          withdrawalDeadline: '2027-03-06',
        },
      ],
      quote:
        'March 1 – by 4 p.m. Nomination Petition Filing Deadline for April Annual School Elections (before 4:00 p.m. of the 50th day preceding the election) … March 6 Deadline for Withdrawal of School Board Candidates (before 44th day preceding election)',
    },
  ],
};
