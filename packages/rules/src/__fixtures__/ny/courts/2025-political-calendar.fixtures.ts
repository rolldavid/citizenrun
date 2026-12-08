// The court contests and filing windows of 2025, as the Erie County Board of Elections' 2025 State
// and Local Political Calendar on the board's own host publishes them (PIPE-rules-fixtures).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { ERIE_COUNTY_COURT, SUPREME_COURT_EIGHTH } from './offices.ts';

const CONTESTS = 'Primary Election- June 24 General Election- November 4';
const CONVENTIONS =
  'Aug 7-13 Dates for holding Judicial District Conventions. §6-158(5) Aug 14 Last day to file certificates of nomination. §6-158(6)';
const DESIGNATING =
  'Feb 25 First day for signing designating petitions. §6-134(4) Mar 31 - Apr 3 Dates for filing designating petitions. §6-158(1) … Apr 7 Last day to accept or decline a designation. §6-158(2)';
const INDEPENDENT =
  'Apr 15 First day for signing independent nominating petitions. §6-138(4) May 20-27 Dates for filing independent nominating petitions. §6-158(9) May 30 Last day to accept or decline a nomination. §6-158(11)';

const PRIMARIES: readonly ContestRef[] = [
  { date: '2025-06-24', kind: 'primary', party: 'democratic' },
  { date: '2025-06-24', kind: 'primary', party: 'republican' },
  { date: '2025-06-24', kind: 'primary', party: 'conservative' },
  { date: '2025-06-24', kind: 'primary', party: 'working_families' },
];
const GENERAL: ContestRef = { date: '2025-11-04', kind: 'general', party: null };

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Erie County Board of Elections, 2025 State and Local Political Calendar',
    url: 'https://elections.erie.gov/pdfs/2025%20Political%20Calendarnew.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'bd32ab6cec07d6252ab46c46a89d950121d252898cd71eccac4a624288add59a',
  },
  contests: [
    {
      id: 'ny-2025-supreme-court-eighth-contests',
      office: SUPREME_COURT_EIGHTH,
      year: 2025,
      expect: [GENERAL],
      quote: `${CONTESTS} … ${CONVENTIONS}`,
    },
    {
      id: 'ny-2025-erie-county-court-contests',
      office: ERIE_COUNTY_COURT,
      year: 2025,
      expect: [...PRIMARIES, GENERAL],
      quote: CONTESTS,
    },
  ],
  cases: [
    {
      id: 'ny-2025-erie-county-court-designating',
      office: ERIE_COUNTY_COURT,
      contest: { date: '2025-06-24', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2025-03-31',
          petitionOpens: '2025-02-25',
          closesOn: '2025-04-03',
          petitionDue: '2025-04-03',
          withdrawalDeadline: '2025-04-07',
        },
      ],
      quote: DESIGNATING,
    },
    {
      id: 'ny-2025-erie-county-court-independent',
      office: ERIE_COUNTY_COURT,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2025-05-20',
          petitionOpens: '2025-04-15',
          closesOn: '2025-05-27',
          petitionDue: '2025-05-27',
          withdrawalDeadline: '2025-05-30',
        },
      ],
      quote: INDEPENDENT,
    },
    {
      id: 'ny-2025-supreme-court-eighth-independent',
      office: SUPREME_COURT_EIGHTH,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2025-05-20',
          petitionOpens: '2025-04-15',
          closesOn: '2025-05-27',
          petitionDue: '2025-05-27',
          withdrawalDeadline: '2025-05-30',
        },
      ],
      quote: INDEPENDENT,
    },
  ],
};
