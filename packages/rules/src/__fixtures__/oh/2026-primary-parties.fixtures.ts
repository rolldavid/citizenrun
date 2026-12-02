// The 2026 primary's party committees, as the Franklin County Board of Elections publishes them on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../types.ts';
import { DEMOCRATIC_COUNTY_CENTRAL_COMMITTEE, DEMOCRATIC_STATE_CENTRAL_COMMITTEE } from './offices.ts';

const PRIMARY_DAY = "Primary Election Day ................................................................................................. May 5, 2026";
const FILING = "Filing Deadline (90 days)................................................................ 4:00 p.m., February 4, 2026";
const STATE_COMMITTEE = "STATE CENTRAL COMMITTEE";
const MAJOR = "Major Party Candidate";
const COUNTY_COMMITTEE = "COUNTY CENTRAL COMMITTEE";
const COUNTY_DEMOCRATIC_NOT_UP = "Major Party Candidate (Democratic County Central Committee is not up in 2026)";
const TERMS = "One from each township and city ward (Democratic 4-year term, Republican 2-year term)";

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: "Franklin County Board of Elections, 2026 Election Schedule with Candidate Requirements",
    url: "https://www.vote.franklincountyohio.gov/getmedia/5a24ba93-6eaa-4cfe-ad8c-77c5aed0e496/2026-Election-Schedule-with-Candidate-Requirements-6",
    retrievedOn: '2026-12-02',
    sha256: 'dfeb41450e364f9f291a2a2ae332a3762c5da0475cad43cb9ee6d69ee13507ed',
  },
  contests: [
    {
      id: 'oh-2026-democratic-county-central-committee',
      office: DEMOCRATIC_COUNTY_CENTRAL_COMMITTEE,
      year: 2026,
      expect: [],
      quote: `${COUNTY_COMMITTEE} … ${COUNTY_DEMOCRATIC_NOT_UP} … ${TERMS}`,
    },
    {
      id: 'oh-2026-democratic-state-central-committee',
      office: DEMOCRATIC_STATE_CENTRAL_COMMITTEE,
      year: 2026,
      expect: [
        { date: '2026-05-05', kind: 'primary', party: 'democratic' },
        { date: '2026-05-05', kind: 'primary', party: 'republican' },
      ],
      quote: `${PRIMARY_DAY} … ${STATE_COMMITTEE} … ${MAJOR}`,
    },
  ],
  cases: [
    {
      id: 'oh-2026-primary-state-central-committee',
      office: DEMOCRATIC_STATE_CENTRAL_COMMITTEE,
      contest: { date: '2026-05-05', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', closesOn: '2026-02-04', closesTime: '16:00', petitionDue: '2026-02-04' }],
      quote: `${PRIMARY_DAY} … ${FILING} … ${STATE_COMMITTEE}`,
    },
  ],
};
