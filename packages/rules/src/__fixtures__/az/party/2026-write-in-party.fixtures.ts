// The precinct committeeman's write-in deadline before the 21 July 2026 primary, from the Greenlee
// County 2026 Election Dates (A.R.S. 16-312(B)(2)).
import type { RulesFixture } from '../../../types.ts';
import { GREENLEE_2026 } from './calendars.ts';
import { PRECINCT_COMMITTEEMAN } from './offices.ts';

const ELECTION_DAY = 'PRIMARY ELECTION DAY July 21, 2026';
const WRITE_IN =
  'Last Day to File Nomination Papers for Write-In Candidates for Precinct Committeemen April 6, 2026';

const PRIMARY = { date: '2026-07-21', kind: 'primary' } as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: GREENLEE_2026,
  contests: [],
  cases: [
    {
      id: 'az-2026-primary-precinct-committeeman-write-in-libertarian',
      office: PRECINCT_COMMITTEEMAN,
      contest: { ...PRIMARY, party: 'libertarian' },
      expect: [{ track: 'write_in', closesOn: '2026-04-06' }],
      quote: `${WRITE_IN} … ${ELECTION_DAY}`,
    },
    {
      id: 'az-2026-primary-precinct-committeeman-write-in-republican',
      office: PRECINCT_COMMITTEEMAN,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [{ track: 'write_in', closesOn: '2026-04-06' }],
      quote: `${WRITE_IN} … ${ELECTION_DAY}`,
    },
  ],
};
