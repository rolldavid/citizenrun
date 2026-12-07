// The November 5, 2024 general election: the at-large State Board of Education member and the
// members of Wards 2, 4, 7 and 8. The 115th day before the election was Saturday, 13 July 2024;
// the Board took the first filings on Monday, 15 July.
import type { RulesFixture } from '../../../types.ts';
import { SBOE_AT_LARGE, SBOE_WARD_1, SBOE_WARD_2, SBOE_WARD_8 } from './offices.ts';

const OFFICES =
  'November 5, 2024 General Election Calendar of Important Dates and Deadlines Candidates for: … At-large Member of the State Board of Education Members of the State Board of Education (Wards 2, 4, 7 & 8) Advisory Neighborhood Commissioners';

const DATES =
  'Friday, June 14, 2024 Board determines signature requirements and makes nominating petitions available for the offices indicated below. … [D.C. Official Code § 1-1001.08(i)(3)-(4) (144 days before the election)]. … Monday, July 15, 2024 Candidates for State Board of Education First day nominating petitions for candidates may be filed [D.C. Official Code §§1-1001.08(n), 1-1021.01 (no earlier than 115 days before the election)]. … Wednesday, August 7, 2024 (5:00 p.m.) Last day to file nominating petitions, petition supplements, Declarations of Candidacy, and any other affidavits, forms, or declarations required for the particular office sought.';

export const fixture: RulesFixture = {
  state: 'DC',
  source: {
    title:
      'District of Columbia Board of Elections, November 5, 2024 General Election Calendar of Important Dates and Deadlines (version of 5 August 2024)',
    url: 'https://www.dcboe.org/getmedia/8463f8bd-b4c1-4698-994c-2a2f494ab1c2/2024-General-Calendar-08052024.pdf',
    retrievedOn: '2026-12-07',
    sha256: '7815e77c956c652a7c0ba9f1dfd489f0787b166692142e8f06ae5ba5783d49ab',
  },
  contests: [
    {
      id: 'dc-2024-general-sboe-at-large',
      office: SBOE_AT_LARGE,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'general', party: null }],
      quote: OFFICES,
    },
    {
      id: 'dc-2024-general-sboe-ward-2',
      office: SBOE_WARD_2,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'general', party: null }],
      quote: OFFICES,
    },
    {
      id: 'dc-2024-general-sboe-ward-1',
      office: SBOE_WARD_1,
      year: 2024,
      expect: [],
      quote: OFFICES,
    },
  ],
  cases: [
    {
      id: 'dc-2024-general-sboeAtLarge',
      office: SBOE_AT_LARGE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          petitionOpens: '2024-06-14',
          opensOn: '2024-07-15',
          closesOn: '2024-08-07',
        },
      ],
      quote: DATES,
    },
    {
      id: 'dc-2024-general-sboeWard8',
      office: SBOE_WARD_8,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          petitionOpens: '2024-06-14',
          opensOn: '2024-07-15',
          closesOn: '2024-08-07',
        },
      ],
      quote: DATES,
    },
  ],
};
