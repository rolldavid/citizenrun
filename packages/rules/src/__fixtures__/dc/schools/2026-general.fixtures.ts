// The November 3, 2026 general election: the State Board of Education members of Wards 1, 3, 5
// and 6, from the Board of Elections' calendar (revision of 1 October 2026).
import type { RulesFixture } from '../../../types.ts';
import { SBOE_AT_LARGE, SBOE_WARD_4, SBOE_WARD_6 } from './offices.ts';

const OFFICES =
  'November 3, 2026 General Election Calendar of Important Dates and Deadlines Candidates for: … Members of the State Board of Education (Wards 1, 3, 5 & 6) Advisory Neighborhood Commissioner';

export const fixture: RulesFixture = {
  state: 'DC',
  source: {
    title:
      'District of Columbia Board of Elections, November 3, 2026 General Election Calendar of Important Dates and Deadlines (Rev. 10/1/2026)',
    url: 'https://dcboe.org/getContentAsset/4d04f4a1-fb2a-4f8a-809f-d3f708f232df/5ebbd046-860b-4ee1-81c8-43d0e3bc446e/2026-General-Election-Calendar-Version-09292026.pdf?language=en',
    retrievedOn: '2026-12-07',
    sha256: '71503d08cdae36fb8343daaaae3e8831be9d861df29469417ae863ee61505d08',
  },
  contests: [
    {
      id: 'dc-2026-general-sboe-ward-6',
      office: SBOE_WARD_6,
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'general', party: null }],
      quote: OFFICES,
    },
    {
      id: 'dc-2026-general-sboe-ward-4',
      office: SBOE_WARD_4,
      year: 2026,
      expect: [],
      quote: OFFICES,
    },
    {
      id: 'dc-2026-general-sboe-at-large',
      office: SBOE_AT_LARGE,
      year: 2026,
      expect: [],
      quote: OFFICES,
    },
  ],
  cases: [
    {
      id: 'dc-2026-general-sboeWard6',
      office: SBOE_WARD_6,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          petitionOpens: '2026-06-12',
          opensOn: '2026-07-13',
          closesOn: '2026-08-05',
        },
      ],
      quote:
        'Friday, June 12, 2026 Board determines signature requirements and makes nominating petitions available for the offices indicated below. … [D.C. Official Code § 1-1001.08(i)(3)-(4) (144 days before the election)]. … Monday, July 13, 2026 Candidates for State Board of Education First day nominating petitions for candidates may be filed [D.C. Official Code § 1-1001.08(n) (no earlier than 115 days before the election)]. Wednesday, August 5, 2026 (5:00 p.m.) Last day to file nominating petitions, petition supplements, Declarations of Candidacy,',
    },
  ],
};
