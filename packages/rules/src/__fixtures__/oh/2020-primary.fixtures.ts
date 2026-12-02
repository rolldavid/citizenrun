// The 2020 primary (as scheduled when the deadline passed), as the Franklin County Board of Elections publishes it on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../types.ts';
import { COUNTY_CENTRAL_COMMITTEE } from './offices.ts';

const PRIMARY_DAY = "Primary Election Day ........................................................................................... March 17, 2020";
const FILING = "Filing Deadline (90 days) ............................................................ 4:00 p.m., December 18, 2019";

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: "Franklin County Board of Elections, 2020 Election Schedule",
    url: "https://vote.franklincountyohio.gov/getmedia/bd32ef13-7216-4e64-9c07-3af86862165f/2020-Election-Schedule",
    retrievedOn: '2026-12-02',
    sha256: '4ca4b7f87d03f57cc22a33004ca021ec7fbd748c04ccb2f8546b7ef703e424fa',
  },
  contests: [],
  cases: [
    {
      id: 'oh-2020-primary-county-central-committee',
      office: COUNTY_CENTRAL_COMMITTEE,
      contest: { date: '2020-03-17', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', closesOn: '2019-12-18', closesTime: '16:00', petitionDue: '2019-12-18' }],
      quote: `${PRIMARY_DAY} … ${FILING} … COUNTY CENTRAL COMMITTEE`,
    },
  ],
};
