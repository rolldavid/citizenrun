// The 2026 elections of Supreme Court Seat B and of the Eighth Judicial District's Department 1 and
// Family Division Department A, as Clark County's 2026 Judicial Candidate Guide publishes them.
import type { RulesFixture } from '../../../types.ts';
import { CLARK_DEPARTMENT_1, CLARK_FAMILY_A, SUPREME_SEAT_B } from './offices.ts';

const ELECTIONS =
  'May 23-June 5, 2026: Early voting for the June 9 Primary Election … October 17-30, 2026: Early voting for the November 3 General Election';
const FILING =
  'Judicial candidates may file to run for office from Monday, January 5, 2026, to Friday, January 16, 2026, 8:00 a.m.-5:00 p.m., except weekends and holidays. … The last day to withdraw candidacy or rescind with- drawal of candidacy is Wednesday, January 28, 2026.';

export const fixture: RulesFixture = {
  state: 'NV',
  source: {
    title: 'Clark County Election Department, 2026 Judicial Candidate Guide',
    url: 'https://www.clarkcountynv.gov/adobe/assets/urn:aaid:aem:4a6a4d7b-d1fe-414c-b726-f93a67f28997/original/as/JCG26.pdf',
    retrievedOn: '2026-12-08',
    sha256: '38a7a1ada197cc37eec3eeb983fc7d87c65f86c5e8de0a6e5fb51c45cde30007',
  },
  contests: [
    {
      id: 'nv-2026-supreme-court-seat-b',
      office: SUPREME_SEAT_B,
      year: 2026,
      expect: [
        { date: '2026-06-09', kind: 'primary', party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${ELECTIONS} … Justice of the Supreme Court, Seats B and D, Filing Fee $300`,
    },
    {
      id: 'nv-2026-clark-department-1',
      office: CLARK_DEPARTMENT_1,
      year: 2026,
      expect: [
        { date: '2026-06-09', kind: 'primary', party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${ELECTIONS} … District Court Judge, Eighth Judicial District, Departments 1-32`,
    },
    {
      id: 'nv-2026-clark-family-department-a',
      office: CLARK_FAMILY_A,
      year: 2026,
      expect: [
        { date: '2026-06-09', kind: 'primary', party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${ELECTIONS} … District Court Judge, Family Division, Eighth Judicial District, Departments A-Z`,
    },
  ],
  cases: [
    {
      id: 'nv-2026-supreme-court-seat-b-filing',
      office: SUPREME_SEAT_B,
      contest: { date: '2026-06-09', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-01-05',
          closesOn: '2026-01-16',
          closesTime: '17:00',
          withdrawalDeadline: '2026-01-28',
        },
      ],
      quote: FILING,
    },
    {
      id: 'nv-2026-clark-department-1-filing',
      office: CLARK_DEPARTMENT_1,
      contest: { date: '2026-06-09', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-01-05',
          closesOn: '2026-01-16',
          closesTime: '17:00',
          withdrawalDeadline: '2026-01-28',
        },
      ],
      quote: FILING,
    },
  ],
};
