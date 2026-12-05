// The 2022 primary's party committees and minor parties, as the Franklin County Board of Elections publishes them on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../types.ts';
import { COUNTY_CENTRAL_COMMITTEE, DEMOCRATIC_COUNTY_CENTRAL_COMMITTEE } from './offices.ts';

const PRIMARY_DAY = "Primary Election Day .................................................................................................May 3, 2022";
const COUNTY_COMMITTEE = "COUNTY CENTRAL COMMITTEE";
const REPUBLICAN_ONLY = "One from each ward – Republican only in 2022";
const TERMS = "(Democratic 4-year term, Republican 2-year term)";
const MINOR = "Minor Party Candidate";
const GREEN = "Green";
const GREEN_SEATS = "Countywide At-Large (7 to be elected – at least one man and one woman, 2-year term)";

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: "Franklin County Board of Elections, 2022 Election Schedule",
    url: "https://vote.franklincountyohio.gov/getmedia/6fb7e1ae-7ab9-41a6-b9ea-6c5e9991db0a/2022-Election-Schedule",
    retrievedOn: '2026-12-02',
    sha256: '8a94226dadf522239f1e031a62a9d3e94e7acbb710b00c30d626f6ef74e9228c',
  },
  contests: [
    {
      id: 'oh-2022-democratic-county-central-committee',
      office: DEMOCRATIC_COUNTY_CENTRAL_COMMITTEE,
      year: 2022,
      expect: [],
      quote: `${COUNTY_COMMITTEE} … ${REPUBLICAN_ONLY} ${TERMS}`,
    },
    {
      id: 'oh-2022-two-year-county-central-committee',
      office: COUNTY_CENTRAL_COMMITTEE,
      year: 2022,
      expect: [
        { date: '2022-05-03', kind: 'primary', party: 'democratic' },
        { date: '2022-05-03', kind: 'primary', party: 'republican' },
        { date: '2022-05-03', kind: 'primary', party: 'green' },
      ],
      quote: `${PRIMARY_DAY} … ${COUNTY_COMMITTEE} … ${REPUBLICAN_ONLY} ${TERMS} ${MINOR} ${GREEN} … ${GREEN_SEATS}`,
    },
  ],
  cases: [],
};
