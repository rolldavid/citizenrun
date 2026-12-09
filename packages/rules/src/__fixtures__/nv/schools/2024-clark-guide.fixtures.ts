// The 2024 primary and general elections, at which the Clark County School District's trustees for
// Districts A, B, C and E, the Regents for Districts 1, 4 and 12 and the State Board of Education's
// members were elected: Clark County Election Department, 2024 Candidate Guide (a Wayback Machine
// copy of its own page, D-955).
import type { RulesFixture } from '../../../types.ts';
import { CLARK_TRUSTEES, REGENTS_DISTRICT_1, STATE_BOARD_DISTRICT_1 } from './offices.ts';

const ELECTIONS_QUOTE =
  'May 25-June 7, 2024: Early voting for the June 11 Primary Election … October 19-November 1, 2024: Early voting for the November 5 General Election';
const FILING_QUOTE =
  'When: Non-judicial candidates may file to run for office from Monday, March 4, 2024, to Friday, March 15, 2024, 8:00 a.m.-5:00 p.m., except weekends and holidays. The last day to change how a name will appear on the ballot is Friday, March 15, 2024. The last day to withdraw candidacy or rescind withdrawal of candidacy is Tuesday, March 26, 2024.';
const FILING = {
  track: 'nonpartisan',
  opensOn: '2024-03-04',
  closesOn: '2024-03-15',
  closesTime: '17:00',
  withdrawalDeadline: '2024-03-26',
} as const;
const ELECTIONS = [
  { date: '2024-06-11', kind: 'primary', party: null },
  { date: '2024-11-05', kind: 'general', party: null },
] as const;
const PRIMARY = { date: '2024-06-11', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NV',
  source: {
    title:
      'Clark County Election Department, 2024 Candidate Guide (web.archive.org capture 20240307055804)',
    url: 'https://files.clarkcountynv.gov/Election%20Department/2024/CG24.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'c1b884a43dd3c24995e8b5507247885cd003129dabd9e13e1d5fbb0955e91b34',
  },
  contests: [
    {
      id: 'nv-2024-clark-trustees',
      office: CLARK_TRUSTEES,
      year: 2024,
      expect: ELECTIONS,
      quote: ELECTIONS_QUOTE,
    },
    {
      id: 'nv-2024-regents-district-1',
      office: REGENTS_DISTRICT_1,
      year: 2024,
      expect: ELECTIONS,
      quote: `${ELECTIONS_QUOTE} … State University Regent Districts 1, 4, and 12`,
    },
    {
      id: 'nv-2024-state-board-district-1',
      office: STATE_BOARD_DISTRICT_1,
      year: 2024,
      expect: ELECTIONS,
      quote: `${ELECTIONS_QUOTE} … Member, State Board of Education, Districts 1 and 3`,
    },
  ],
  cases: [
    {
      id: 'nv-2024-primary-clarkTrustees',
      office: CLARK_TRUSTEES,
      contest: PRIMARY,
      expect: [FILING],
      quote: FILING_QUOTE,
    },
    {
      id: 'nv-2024-primary-regentsDistrict1',
      office: REGENTS_DISTRICT_1,
      contest: PRIMARY,
      expect: [FILING],
      quote: FILING_QUOTE,
    },
    {
      id: 'nv-2024-primary-stateBoardDistrict1',
      office: STATE_BOARD_DISTRICT_1,
      contest: PRIMARY,
      expect: [FILING],
      quote: FILING_QUOTE,
    },
  ],
};
