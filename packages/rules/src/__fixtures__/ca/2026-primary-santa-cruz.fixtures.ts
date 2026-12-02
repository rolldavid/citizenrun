import type { RulesFixture } from '../../types.ts';
import { SUPERIOR_COURT } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'CA',
  source: {
    title:
      'Candidate Checklist for the June 2, 2026, Election, Santa Cruz County Elections Department',
    url: 'https://www.votescount.santacruzcountyca.gov/Portals/16/jun26/6-2-2026%20Candidate%20Checklist.pdf',
    retrievedOn: '2026-12-02',
    sha256: '8c0cc0d95fc0a4c1c70fd60fd77e761c5cb1c3b167ce3006430a09ba74161206',
  },
  contests: [],
  cases: [
    {
      id: 'ca-2026-primary-superior-court-santa-cruz',
      office: SUPERIOR_COURT,
      contest: { date: '2026-06-02', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-01-26',
          closesOn: '2026-02-04',
          closesTime: null,
        },
      ],
      quote:
        'Listed below is a description of the various mandatory and optional forms to be filed for candidacy in the June 2, 2026, Election. … Declaration of Intention Judicial candidates only Jan 26 – Feb 4 (E-127 to E-118)',
    },
  ],
};
