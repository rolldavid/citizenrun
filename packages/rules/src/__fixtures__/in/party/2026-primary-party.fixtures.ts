// The Democratic Party's precinct committeemen at the May 5, 2026 primary, from the Election
// Division's 2026 calendar; the Republican Party elects none that year.
import type { RulesFixture } from '../../../types.ts';
import {
  CALENDAR_2026,
  DEMOCRATIC_PRECINCT_COMMITTEEMAN,
  REPUBLICAN_PRECINCT_COMMITTEEMAN,
} from './offices.ts';

const PRIMARY = 'TUESDAY, MAY 5, 2026 PRIMARY ELECTION DAY';
const FIRST_DAY =
  'WEDNESDAY, JANUARY 7, 2026 … CAN First day an individual may file a declaration of candidacy with a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration for election as a Democratic Party precinct committeeman in the 2026 primary.';
const DEADLINE =
  'FRIDAY, FEBRUARY 6, 2026 … CAN DEADLINE, by noon, for an individual to file a declaration of candidacy with a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration for election as a Democratic Party precinct committeeman in the 2026 primary.';

export const fixture: RulesFixture = {
  state: 'IN',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'in-2026-democratic-precinct-committee-contests',
      office: DEMOCRATIC_PRECINCT_COMMITTEEMAN,
      year: 2026,
      expect: [{ date: '2026-05-05', kind: 'primary', party: 'democratic' }],
      quote: `Democratic Party precinct committeemen elected at the primary election … ${PRIMARY}`,
    },
    {
      id: 'in-2026-republican-precinct-committee-contests',
      office: REPUBLICAN_PRECINCT_COMMITTEEMAN,
      year: 2026,
      expect: [],
      quote: 'NOTE: Republican Party Precinct Committeemen are elected in 2028.',
    },
  ],
  cases: [
    {
      id: 'in-2026-primary-democraticPrecinctCommitteeman',
      office: DEMOCRATIC_PRECINCT_COMMITTEEMAN,
      contest: { date: '2026-05-05', kind: 'primary', party: 'democratic' },
      expect: [
        { track: 'party_primary', opensOn: '2026-01-07', closesOn: '2026-02-06', closesTime: '12:00' },
      ],
      quote: `${FIRST_DAY} … ${DEADLINE} … ${PRIMARY}`,
    },
  ],
};
