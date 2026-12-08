// The court contests and filing windows of 2024, as the Erie County Board of Elections' 2024 State
// and Local Political Calendar on the board's own host publishes them (PIPE-rules-fixtures).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { ERIE_COUNTY_COURT, SUPREME_COURT_EIGHTH } from './offices.ts';

const CONTESTS = 'Primary Election- June 25 General Election- November 5';
const CONVENTIONS =
  'Aug 8-14 Dates for holding Judicial District Conventions. §6-158(5) Aug 15 Last day to file certificates of nomination. §6-158(6)';
const DESIGNATING =
  'Feb 27 First day for signing designating petitions. §6-134(4) Apr 1-4 Dates for filing designating petitions. §6-158(1) … Apr 8 Last day to accept or decline a designation. §6-158(2)';
const INDEPENDENT =
  'Apr 16 First day for signing independent nominating petitions. §6-138(4) May 21-28 Dates for filing independent nominating petitions. §6-158(9) May 31 Last day to accept or decline a nomination. §6-158(11)';

const PRIMARIES: readonly ContestRef[] = [
  { date: '2024-06-25', kind: 'primary', party: 'democratic' },
  { date: '2024-06-25', kind: 'primary', party: 'republican' },
  { date: '2024-06-25', kind: 'primary', party: 'conservative' },
  { date: '2024-06-25', kind: 'primary', party: 'working_families' },
];
const GENERAL: ContestRef = { date: '2024-11-05', kind: 'general', party: null };

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Erie County Board of Elections, 2024 State and Local Political Calendar',
    url: 'https://elections.erie.gov/pdfs/2024%20Political%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'df82bd812664d2e4e2c97e917b871c2fa2dab61def6fea079265fb20c2ed7f31',
  },
  contests: [
    {
      id: 'ny-2024-supreme-court-eighth-contests',
      office: SUPREME_COURT_EIGHTH,
      year: 2024,
      expect: [GENERAL],
      quote: `${CONTESTS} … ${CONVENTIONS}`,
    },
    {
      id: 'ny-2024-erie-county-court-contests',
      office: ERIE_COUNTY_COURT,
      year: 2024,
      expect: [...PRIMARIES, GENERAL],
      quote: CONTESTS,
    },
  ],
  cases: [
    {
      id: 'ny-2024-erie-county-court-designating',
      office: ERIE_COUNTY_COURT,
      contest: { date: '2024-06-25', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-04-01',
          petitionOpens: '2024-02-27',
          closesOn: '2024-04-04',
          petitionDue: '2024-04-04',
          withdrawalDeadline: '2024-04-08',
        },
      ],
      quote: DESIGNATING,
    },
    {
      id: 'ny-2024-erie-county-court-independent',
      office: ERIE_COUNTY_COURT,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2024-05-21',
          petitionOpens: '2024-04-16',
          closesOn: '2024-05-28',
          petitionDue: '2024-05-28',
          withdrawalDeadline: '2024-05-31',
        },
      ],
      quote: INDEPENDENT,
    },
    {
      id: 'ny-2024-supreme-court-eighth-independent',
      office: SUPREME_COURT_EIGHTH,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2024-05-21',
          petitionOpens: '2024-04-16',
          closesOn: '2024-05-28',
          petitionDue: '2024-05-28',
          withdrawalDeadline: '2024-05-31',
        },
      ],
      quote: INDEPENDENT,
    },
  ],
};
