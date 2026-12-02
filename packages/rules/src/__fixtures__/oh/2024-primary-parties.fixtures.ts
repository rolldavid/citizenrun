// The 2024 primary's party committees, as the Franklin County Board of Elections publishes them on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../types.ts';
import { DEMOCRATIC_COUNTY_CENTRAL_COMMITTEE, DEMOCRATIC_STATE_CENTRAL_COMMITTEE } from './offices.ts';

const PRIMARY_DAY = "Primary Election Day ........................................................................................... March 19, 2024";
const STATE_COMMITTEE = "STATE CENTRAL COMMITTEE";
const STATE_DEMOCRATIC_NOT_UP = "Major Party Candidate (State Democratic Committee not up for election in 2024)";
const COUNTY_COMMITTEE = "COUNTY CENTRAL COMMITTEE";
const TERMS = "One from each township and city ward (Democratic 4-year term, Republican 2-year term)";

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: "Franklin County Board of Elections, 2024 Election Schedule",
    url: "https://www.vote.franklincountyohio.gov/getmedia/f2033e28-b791-4516-8b39-bc7df5ff4eb2/2024-Election-Schedule",
    retrievedOn: '2026-12-02',
    sha256: '422ebfae6485639fe9bfdf6c24d10780af68329fac41ef443627526684eea7f5',
  },
  contests: [
    {
      id: 'oh-2024-democratic-county-central-committee',
      office: DEMOCRATIC_COUNTY_CENTRAL_COMMITTEE,
      year: 2024,
      expect: [
        { date: '2024-03-19', kind: 'primary', party: 'democratic' },
        { date: '2024-03-19', kind: 'primary', party: 'republican' },
      ],
      quote: `${PRIMARY_DAY} … ${COUNTY_COMMITTEE} … ${TERMS}`,
    },
    {
      id: 'oh-2024-democratic-state-central-committee',
      office: DEMOCRATIC_STATE_CENTRAL_COMMITTEE,
      year: 2024,
      expect: [],
      quote: `${STATE_COMMITTEE} … ${STATE_DEMOCRATIC_NOT_UP}`,
    },
  ],
  cases: [],
};
