// The precinct committeemen at the 2 August 2022 primary, from the Greenlee County 2022 Election
// Dates: the nomination paper and petition window (A.R.S. 16-311(A), 16-314(A)), whose first day
// the calendar moves from Saturday 5 March to Monday 7 March, and the precinct committeeman's
// write-in deadline (16-312(B)(2)).
import type { RulesFixture } from '../../../types.ts';
import { GREENLEE_2022 } from './calendars.ts';
import { PRECINCT_COMMITTEEMAN } from './offices.ts';

const ELECTION_DAY = 'PRIMARY ELECTION DAY August 2, 2022';
const WINDOW = 'Candidate Nomination Petitions & Papers March 7, 2022 – April 4, 2022';
const WRITE_IN =
  'Last Day to File Nomination Papers for Write-In Candidate for Precinct Committeeman April 18, 2022';

const PRIMARY = { date: '2022-08-02', kind: 'primary' } as const;

const EXPECT = [
  { track: 'party_primary', opensOn: '2022-03-07', closesOn: '2022-04-04' },
  { track: 'write_in', closesOn: '2022-04-18' },
] as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: GREENLEE_2022,
  contests: [
    {
      id: 'az-2022-precinct-committeeman-contests',
      office: PRECINCT_COMMITTEEMAN,
      year: 2022,
      expect: [
        { ...PRIMARY, party: 'democratic' },
        { ...PRIMARY, party: 'republican' },
      ],
      quote: `${WRITE_IN} … ${ELECTION_DAY}`,
    },
  ],
  cases: [
    {
      id: 'az-2022-primary-precinct-committeeman-republican',
      office: PRECINCT_COMMITTEEMAN,
      contest: { ...PRIMARY, party: 'republican' },
      expect: EXPECT,
      quote: `${WINDOW} … ${WRITE_IN} … ${ELECTION_DAY}`,
    },
    {
      id: 'az-2022-primary-precinct-committeeman-democratic',
      office: PRECINCT_COMMITTEEMAN,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: EXPECT,
      quote: `${WINDOW} … ${WRITE_IN} … ${ELECTION_DAY}`,
    },
  ],
};
