// The precinct committeemen at the 30 July 2024 primary, from the Greenlee County 2024 Election
// Dates: the last day of the nomination paper and petition window (A.R.S. 16-311(A), 16-314(A)) and
// the precinct committeeman's write-in deadline (16-312(B)(2)). The calendar prints the window's
// first day as Saturday 2 March, the 150th day unmoved; the newer 2026 publication moves that day
// to the next business day, which governs the rule (D-962), so the 2024 first day is not a case.
import type { RulesFixture } from '../../../types.ts';
import { GREENLEE_2024 } from './calendars.ts';
import { PRECINCT_COMMITTEEMAN } from './offices.ts';

const ELECTION_DAY = 'PRIMARY ELECTION DAY July 30, 2024';
const WINDOW = 'Candidate Nomination Petitions & Papers March 2, 2024 – April 1, 2024';
const WRITE_IN =
  'Last Day to File Nomination Papers for Write-In Candidates for Precinct Committeeman April 15, 2024';

const PRIMARY = { date: '2024-07-30', kind: 'primary' } as const;

const EXPECT = [
  { track: 'party_primary', closesOn: '2024-04-01' },
  { track: 'write_in', closesOn: '2024-04-15' },
] as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: GREENLEE_2024,
  contests: [
    {
      id: 'az-2024-precinct-committeeman-contests',
      office: PRECINCT_COMMITTEEMAN,
      year: 2024,
      expect: [
        { ...PRIMARY, party: 'democratic' },
        { ...PRIMARY, party: 'green' },
        { ...PRIMARY, party: 'libertarian' },
        { ...PRIMARY, party: 'no_labels' },
        { ...PRIMARY, party: 'republican' },
      ],
      quote: `${WRITE_IN} … ${ELECTION_DAY}`,
    },
  ],
  cases: [
    {
      id: 'az-2024-primary-precinct-committeeman-republican',
      office: PRECINCT_COMMITTEEMAN,
      contest: { ...PRIMARY, party: 'republican' },
      expect: EXPECT,
      quote: `${WINDOW} … ${WRITE_IN} … ${ELECTION_DAY}`,
    },
    {
      id: 'az-2024-primary-precinct-committeeman-libertarian',
      office: PRECINCT_COMMITTEEMAN,
      contest: { ...PRIMARY, party: 'libertarian' },
      expect: EXPECT,
      quote: `${WINDOW} … ${WRITE_IN} … ${ELECTION_DAY}`,
    },
  ],
};
