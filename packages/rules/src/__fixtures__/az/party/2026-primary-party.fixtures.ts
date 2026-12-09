// The precinct committeemen at the 21 July 2026 primary, from Greenlee County's list of the offices
// up for 2026: elected at the primary, with the filing period of A.R.S. 16-311(A) and 16-314(A),
// whose first day the county moves from Saturday 21 February (the 150th day) to Monday 23 February.
import type { RulesFixture } from '../../../types.ts';
import { GREENLEE_2026_OFFICES } from './calendars.ts';
import { PRECINCT_COMMITTEEMAN } from './offices.ts';

const PRECINCT_COMMITTEEMEN =
  'PRECINCT COMMITTEEMEN File with: Greenlee County Elections Department … Elected at the July 21, 2026 Primary Election Filing period: February 23, 2026 – March 23, 2026';

const PRIMARY = { date: '2026-07-21', kind: 'primary' } as const;

const EXPECT = [{ track: 'party_primary', opensOn: '2026-02-23', closesOn: '2026-03-23' }] as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: GREENLEE_2026_OFFICES,
  contests: [
    {
      id: 'az-2026-precinct-committeeman-contests',
      office: PRECINCT_COMMITTEEMAN,
      year: 2026,
      expect: [
        { ...PRIMARY, party: 'democratic' },
        { ...PRIMARY, party: 'green' },
        { ...PRIMARY, party: 'libertarian' },
        { ...PRIMARY, party: 'no_labels' },
        { ...PRIMARY, party: 'republican' },
      ],
      quote: PRECINCT_COMMITTEEMEN,
    },
  ],
  cases: [
    {
      id: 'az-2026-primary-precinct-committeeman-republican',
      office: PRECINCT_COMMITTEEMAN,
      contest: { ...PRIMARY, party: 'republican' },
      expect: EXPECT,
      quote: PRECINCT_COMMITTEEMEN,
    },
    {
      id: 'az-2026-primary-precinct-committeeman-democratic',
      office: PRECINCT_COMMITTEEMAN,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: EXPECT,
      quote: PRECINCT_COMMITTEEMEN,
    },
  ],
};
