// The November 8, 2022 general election: the State Board of Education members of Wards 1, 3, 5
// and 6, from the Board of Elections' calendar (a Wayback Machine copy of its own file, D-955).
import type { RulesFixture } from '../../../types.ts';
import { SBOE_AT_LARGE, SBOE_WARD_1, SBOE_WARD_2, SBOE_WARD_3 } from './offices.ts';

const OFFICES =
  'November 8, 2022 General Election Calendar of Important Dates and Deadlines Candidates for: … Ward Member of the State Board of Education (Wards 1, 3, 5 & 6) Advisory Neighborhood Commissioner';

export const fixture: RulesFixture = {
  state: 'DC',
  source: {
    title:
      'District of Columbia Board of Elections, November 8, 2022 General Election Calendar of Important Dates and Deadlines (web.archive.org capture 20231129045846)',
    url: 'https://dcboe.org/PDFFiles/FINAL-November-8-2022-General-Election-Calendar-101722.pdf',
    retrievedOn: '2026-12-07',
    sha256: '20506a2743576ec4f01b0b6ef43ee839d2247f9b404b3eac531fe239dbf99072',
  },
  contests: [
    {
      id: 'dc-2022-general-sboe-ward-1',
      office: SBOE_WARD_1,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'general', party: null }],
      quote: OFFICES,
    },
    {
      id: 'dc-2022-general-sboe-ward-3',
      office: SBOE_WARD_3,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'general', party: null }],
      quote: OFFICES,
    },
    {
      id: 'dc-2022-general-sboe-ward-2',
      office: SBOE_WARD_2,
      year: 2022,
      expect: [],
      quote: OFFICES,
    },
    {
      id: 'dc-2022-general-sboe-at-large',
      office: SBOE_AT_LARGE,
      year: 2022,
      expect: [],
      quote: OFFICES,
    },
  ],
  cases: [
    {
      id: 'dc-2022-general-sboeWard1',
      office: SBOE_WARD_1,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          petitionOpens: '2022-06-17',
          opensOn: '2022-07-18',
          closesOn: '2022-08-10',
        },
      ],
      quote:
        'Friday, June 17, 2022 Board determines signature requirements and makes petitions available for the following offices: [D.C. Official Code §§ 1-1001.08(j)(1), (n)(B) (144 days before the election)]: … Monday, July 18, 2022 Candidates for State Board of Education First day nominating petitions for candidates may be filed [D.C. Official Code §§1-1001.08(n), 1-1021.01 (no earlier than 115 days before the election)]. … Wednesday, August 10, 2022 (at 5:00 p.m.) Last day to file nominating petitions, petition supplements, Declarations of Candidacy',
    },
  ],
};
