// The precinct committee seats at the May 17, 2022 primary, from the Bingham County Clerk's election
// calendar for 2022 (published 12/29/2021).
import type { RulesFixture } from '../../../types.ts';
import { PRECINCT_COMMITTEEMAN } from './offices.ts';

const HEADING =
  'ELECTION CALENDAR FOR 2022 NOTICE IS HEREBY GIVEN: That the following taxing districts will be conducting elections in BINGHAM COUNTY during calendar year 2022:';
const REPUBLICAN = 'REPUBLICAN PRECINT COMMITTTE MEMBERS - 2 year term';
const DEMOCRATIC = 'DEMOCRATIC PRECINCT COMMITTEE MEMBERS - 2 year term';
const DATES = 'May 17, 2022 8:00 a.m. February 28, 2022 to 5:00 p.m. March 11, 2022';

const EXPECT = [
  {
    track: 'party_primary',
    opensOn: '2022-02-28',
    closesOn: '2022-03-11',
    closesTime: '17:00',
  },
] as const;

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title: 'Election Calendar for 2022, Bingham County Clerk (published 12/29/2021)',
    url: 'https://web.binghamid.gov/clerk/Elections/Election_Calendar_2022.html',
    retrievedOn: '2026-12-07',
    sha256: '3d5a46033bfc5022715cb40d07c909ca6673a242ab70b6325f519d1a14c3d4b2',
  },
  contests: [],
  cases: [
    {
      id: 'id-2022-primary-precinctCommitteeman-republican',
      office: PRECINCT_COMMITTEEMAN,
      contest: { date: '2022-05-17', kind: 'primary', party: 'republican' },
      expect: EXPECT,
      quote: `${HEADING} … ${REPUBLICAN} … ${DATES}`,
    },
    {
      id: 'id-2022-primary-precinctCommitteeman-democratic',
      office: PRECINCT_COMMITTEEMAN,
      contest: { date: '2022-05-17', kind: 'primary', party: 'democratic' },
      expect: EXPECT,
      quote: `${HEADING} … ${DEMOCRATIC} … ${DATES}`,
    },
  ],
};
