// The court contests and filing windows of 2023, as the Erie County Board of Elections' 2023 State
// and Local Political Calendar on the board's own host publishes them (PIPE-rules-fixtures).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { ERIE_COUNTY_COURT, SUPREME_COURT_EIGHTH } from './offices.ts';

const CONTESTS = 'Primary Election- June 27 General Election- November 7';
const CONVENTIONS =
  'Aug 10-16 Dates for holding Judicial District Conventions. §6-158(5) Aug 17 Last day to file certificates of nomination. §6-158(6)';
const DESIGNATING =
  'Feb 28 First day for signing designating petitions. §6-134(4) Apr 3-6 Dates for filing designating petitions. §6-158(1) … Apr 10 Last day to accept or decline a designation. §6-158(2)';
const INDEPENDENT =
  'Apr 18 First day for signing independent nominating petitions. §6-138(4) May 23-30 Dates for filing independent nominating petitions. §6-158(9) June 2 Last day to accept or decline a nomination. §6-158(11)';

const PRIMARIES: readonly ContestRef[] = [
  { date: '2023-06-27', kind: 'primary', party: 'democratic' },
  { date: '2023-06-27', kind: 'primary', party: 'republican' },
  { date: '2023-06-27', kind: 'primary', party: 'conservative' },
  { date: '2023-06-27', kind: 'primary', party: 'working_families' },
];
const GENERAL: ContestRef = { date: '2023-11-07', kind: 'general', party: null };

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Erie County Board of Elections, 2023 State and Local Political Calendar',
    url: 'https://elections.erie.gov/pdfs/2023%20Political%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '0ef95895c27b976a3b5b6617d315e471dc4723ed24ccb9cb3b72eed48c8abb10',
  },
  contests: [
    {
      id: 'ny-2023-supreme-court-eighth-contests',
      office: SUPREME_COURT_EIGHTH,
      year: 2023,
      expect: [GENERAL],
      quote: `${CONTESTS} … ${CONVENTIONS}`,
    },
    {
      id: 'ny-2023-erie-county-court-contests',
      office: ERIE_COUNTY_COURT,
      year: 2023,
      expect: [...PRIMARIES, GENERAL],
      quote: CONTESTS,
    },
  ],
  cases: [
    {
      id: 'ny-2023-erie-county-court-designating',
      office: ERIE_COUNTY_COURT,
      contest: { date: '2023-06-27', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2023-04-03',
          petitionOpens: '2023-02-28',
          closesOn: '2023-04-06',
          petitionDue: '2023-04-06',
          withdrawalDeadline: '2023-04-10',
        },
      ],
      quote: DESIGNATING,
    },
    {
      id: 'ny-2023-erie-county-court-independent',
      office: ERIE_COUNTY_COURT,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2023-05-23',
          petitionOpens: '2023-04-18',
          closesOn: '2023-05-30',
          petitionDue: '2023-05-30',
          withdrawalDeadline: '2023-06-02',
        },
      ],
      quote: INDEPENDENT,
    },
    {
      id: 'ny-2023-supreme-court-eighth-independent',
      office: SUPREME_COURT_EIGHTH,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2023-05-23',
          petitionOpens: '2023-04-18',
          closesOn: '2023-05-30',
          petitionDue: '2023-05-30',
          withdrawalDeadline: '2023-06-02',
        },
      ],
      quote: INDEPENDENT,
    },
  ],
};
