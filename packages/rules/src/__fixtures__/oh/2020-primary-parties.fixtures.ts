// The 2020 primary's party committees and minor parties, as the Franklin County Board of Elections publishes them on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../types.ts';
import { COUNTY, DEMOCRATIC_COUNTY_CENTRAL_COMMITTEE } from './offices.ts';

const PRIMARY_DAY = "Primary Election Day ........................................................................................... March 17, 2020";
const GENERAL_DAY = "General Election Day ........................................................................................November 3, 2020";
const STATE_COMMITTEE = "STATE CENTRAL COMMITTEE";
const MINOR = "Minor Party Candidate";
const GREEN = "Green";
const LIBERTARIAN = "Libertarian";
const COUNTY_COMMITTEE = "COUNTY CENTRAL COMMITTEE";
const TERMS = "One from each township and city ward (Democratic 4-year term, Republican 2-year term)";

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: "Franklin County Board of Elections, 2020 Election Schedule",
    url: "https://vote.franklincountyohio.gov/getmedia/bd32ef13-7216-4e64-9c07-3af86862165f/2020-Election-Schedule",
    retrievedOn: '2026-12-02',
    sha256: '4ca4b7f87d03f57cc22a33004ca021ec7fbd748c04ccb2f8546b7ef703e424fa',
  },
  contests: [
    {
      id: 'oh-2020-county-commissioner-party-primaries',
      office: COUNTY.commissioner,
      year: 2020,
      expect: [
        { date: '2020-03-17', kind: 'primary', party: 'democratic' },
        { date: '2020-03-17', kind: 'primary', party: 'republican' },
        { date: '2020-03-17', kind: 'primary', party: 'green' },
        { date: '2020-03-17', kind: 'primary', party: 'libertarian' },
        { date: '2020-11-03', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_DAY} … ${GENERAL_DAY} … ${STATE_COMMITTEE} … ${MINOR} … ${GREEN} … ${LIBERTARIAN}`,
    },
    {
      id: 'oh-2020-democratic-county-central-committee',
      office: DEMOCRATIC_COUNTY_CENTRAL_COMMITTEE,
      year: 2020,
      expect: [
        { date: '2020-03-17', kind: 'primary', party: 'democratic' },
        { date: '2020-03-17', kind: 'primary', party: 'republican' },
        { date: '2020-03-17', kind: 'primary', party: 'green' },
        { date: '2020-03-17', kind: 'primary', party: 'libertarian' },
      ],
      quote: `${PRIMARY_DAY} … ${COUNTY_COMMITTEE} … ${TERMS}`,
    },
  ],
  cases: [],
};
