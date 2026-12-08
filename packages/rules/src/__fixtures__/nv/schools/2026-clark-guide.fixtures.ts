// The 2026 primary and general elections, at which the Clark County School District's trustees for
// Districts D, F and G and the Regents for Districts 2, 3 and 5 are elected: Clark County Election
// Department, 2026 Candidate Guide.
import type { RulesFixture } from '../../../types.ts';
import { CLARK_TRUSTEES, REGENTS_DISTRICT_2 } from './offices.ts';

const ELECTIONS_QUOTE =
  'May 23-June 5, 2026: Early voting for the June 9 Primary Election … October 17-30, 2026: Early voting for the November 3 General Election';
const FILING_QUOTE =
  'Non-judicial candidates may file to run for office from Monday, March 2, 2026, to Friday, March 13, 2026, 8:00 a.m.-5:00 p.m., except weekends and holidays. The last day to change how a name will appear on the ballot is Friday, March 13, 2026. The last day to withdraw candidacy or rescind withdrawal of candidacy is Tuesday, March 24, 2026. See NRS 293.177 and 293.202.';
const FILING = {
  track: 'nonpartisan',
  opensOn: '2026-03-02',
  closesOn: '2026-03-13',
  closesTime: '17:00',
  withdrawalDeadline: '2026-03-24',
} as const;
const ELECTIONS = [
  { date: '2026-06-09', kind: 'primary', party: null },
  { date: '2026-11-03', kind: 'general', party: null },
] as const;
const PRIMARY = { date: '2026-06-09', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NV',
  source: {
    title: 'Clark County Election Department, 2026 Candidate Guide',
    url: 'https://www.clarkcountynv.gov/adobe/assets/urn:aaid:aem:87081077-a781-4f1b-a628-0865c869eaea/original/as/cg26.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'fbf48c03c4228fa177709b015218dd08cf67bc578e3c2a4249b944ef10417488',
  },
  contests: [
    {
      id: 'nv-2026-clark-trustees',
      office: CLARK_TRUSTEES,
      year: 2026,
      expect: ELECTIONS,
      quote: `${ELECTIONS_QUOTE} … Clark County School District Trustee, Districts D, F, and G`,
    },
    {
      id: 'nv-2026-regents-district-2',
      office: REGENTS_DISTRICT_2,
      year: 2026,
      expect: ELECTIONS,
      quote: `${ELECTIONS_QUOTE} … Board of Regents Districts 2, 3, and 5`,
    },
  ],
  cases: [
    {
      id: 'nv-2026-primary-clarkTrustees',
      office: CLARK_TRUSTEES,
      contest: PRIMARY,
      expect: [FILING],
      quote: FILING_QUOTE,
    },
    {
      id: 'nv-2026-primary-regentsDistrict2',
      office: REGENTS_DISTRICT_2,
      contest: PRIMARY,
      expect: [FILING],
      quote: FILING_QUOTE,
    },
  ],
};
