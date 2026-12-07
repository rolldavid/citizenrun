// The Republican Party's precinct committeemen at the May 7, 2024 primary, from the Election
// Division's 2024 calendar; the Democratic Party elected none that year.
import type { RulesFixture } from '../../../types.ts';
import {
  CALENDAR_2024,
  DEMOCRATIC_PRECINCT_COMMITTEEMAN,
  REPUBLICAN_PRECINCT_COMMITTEEMAN,
} from './offices.ts';

const PRIMARY = 'TUESDAY, MAY 7, 2024 PRIMARY ELECTION DAY';
const FIRST_DAY =
  'WEDNESDAY, JANUARY 10, 2024 CAN First day an individual may file a declaration of candidacy with a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration for election as a Republican Party precinct committeeman in the 2024 primary.';
const DEADLINE =
  'FRIDAY, FEBRUARY 9, 2024 … CAN DEADLINE, by noon, for an individual to file a declaration of candidacy with a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration for election as a Republican Party precinct committeeman in the 2024 primary.';

export const fixture: RulesFixture = {
  state: 'IN',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'in-2024-republican-precinct-committee-contests',
      office: REPUBLICAN_PRECINCT_COMMITTEEMAN,
      year: 2024,
      expect: [{ date: '2024-05-07', kind: 'primary', party: 'republican' }],
      quote: `Republican Party precinct committeemen elected at the primary election … ${PRIMARY}`,
    },
    {
      id: 'in-2024-democratic-precinct-committee-contests',
      office: DEMOCRATIC_PRECINCT_COMMITTEEMAN,
      year: 2024,
      expect: [],
      quote: 'NOTE: Democratic Party Precinct Committeemen are elected in 2026.',
    },
  ],
  cases: [
    {
      id: 'in-2024-primary-republicanPrecinctCommitteeman',
      office: REPUBLICAN_PRECINCT_COMMITTEEMAN,
      contest: { date: '2024-05-07', kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', opensOn: '2024-01-10', closesOn: '2024-02-09', closesTime: '12:00' },
      ],
      quote: `${FIRST_DAY} … ${DEADLINE} … ${PRIMARY}`,
    },
  ],
};
