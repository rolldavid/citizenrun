// The court contests and filing windows of 2026, as the Erie County Board of Elections' 2026 State
// and Local Political Calendar on the board's own host publishes them (PIPE-rules-fixtures).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { ERIE_COUNTY_COURT, SUPREME_COURT_EIGHTH } from './offices.ts';

const CONTESTS = 'Primary Election- June 23 General Election- November 3';
const CONVENTIONS =
  'Aug 6-12 Dates for holding Judicial District Conventions. §6-158(5) Aug 13 Last day to file certificates of nomination. §6-158(6)';
const DESIGNATING =
  'Feb 24 First day for signing designating petitions. §6-134(4) Mar 30 - Apr 6 Dates for filing designating petitions. §6-158(1) … Apr 10 Last day to accept or decline a designation. §6-158(2)';
const INDEPENDENT =
  'Apr 14 First day for signing independent nominating petitions. §6-138(4) May 19-26 Dates for filing independent nominating petitions. §6-158(9) May 29 Last day to accept or decline a nomination. §6-158(11)';

const PRIMARIES: readonly ContestRef[] = [
  { date: '2026-06-23', kind: 'primary', party: 'democratic' },
  { date: '2026-06-23', kind: 'primary', party: 'republican' },
  { date: '2026-06-23', kind: 'primary', party: 'conservative' },
  { date: '2026-06-23', kind: 'primary', party: 'working_families' },
];
const GENERAL: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Erie County Board of Elections, 2026 State and Local Political Calendar',
    url: 'https://elections.erie.gov/pdfs/2026%20Political%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'c228b43cfaf7eace877c335f2721c0f2aaaf0137544d2e8db4376e1d89c1de65',
  },
  contests: [
    {
      id: 'ny-2026-supreme-court-eighth-contests',
      office: SUPREME_COURT_EIGHTH,
      year: 2026,
      expect: [GENERAL],
      quote: `${CONTESTS} … ${CONVENTIONS}`,
    },
    {
      id: 'ny-2026-erie-county-court-contests',
      office: ERIE_COUNTY_COURT,
      year: 2026,
      expect: [...PRIMARIES, GENERAL],
      quote: CONTESTS,
    },
  ],
  cases: [
    {
      id: 'ny-2026-erie-county-court-designating',
      office: ERIE_COUNTY_COURT,
      contest: { date: '2026-06-23', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-03-30',
          petitionOpens: '2026-02-24',
          closesOn: '2026-04-06',
          petitionDue: '2026-04-06',
          withdrawalDeadline: '2026-04-10',
        },
      ],
      quote: DESIGNATING,
    },
    {
      id: 'ny-2026-erie-county-court-independent',
      office: ERIE_COUNTY_COURT,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2026-05-19',
          petitionOpens: '2026-04-14',
          closesOn: '2026-05-26',
          petitionDue: '2026-05-26',
          withdrawalDeadline: '2026-05-29',
        },
      ],
      quote: INDEPENDENT,
    },
    {
      id: 'ny-2026-supreme-court-eighth-independent',
      office: SUPREME_COURT_EIGHTH,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2026-05-19',
          petitionOpens: '2026-04-14',
          closesOn: '2026-05-26',
          petitionDue: '2026-05-26',
          withdrawalDeadline: '2026-05-29',
        },
      ],
      quote: INDEPENDENT,
    },
  ],
};
