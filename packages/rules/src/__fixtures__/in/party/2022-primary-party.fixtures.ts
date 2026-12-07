// The Democratic Party's precinct committeemen at the May 3, 2022 primary, from the Election
// Division's 2022 calendar; the Republican Party elected none that year.
import type { RulesFixture } from '../../../types.ts';
import {
  CALENDAR_2022,
  DEMOCRATIC_PRECINCT_COMMITTEEMAN,
  REPUBLICAN_PRECINCT_COMMITTEEMAN,
} from './offices.ts';

const PRIMARY = 'TUESDAY, MAY 3, 2022 PRIMARY ELECTION DAY';
const FIRST_DAY =
  'WEDNESDAY, JANUARY 5, 2022 … CAN First day an individual may file a declaration of candidacy with a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration for election as a Democratic Party precinct committeeman in the 2022 primary.';
const DEADLINE =
  'FRIDAY, FEBRUARY 4, 2022 … CAN DEADLINE, by noon, for an individual to file a declaration of candidacy with a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration for election as a Democratic Party precinct committeeman in the 2022 primary.';

export const fixture: RulesFixture = {
  state: 'IN',
  source: CALENDAR_2022,
  contests: [
    {
      id: 'in-2022-democratic-precinct-committee-contests',
      office: DEMOCRATIC_PRECINCT_COMMITTEEMAN,
      year: 2022,
      expect: [{ date: '2022-05-03', kind: 'primary', party: 'democratic' }],
      quote: `Democratic Party precinct committeemen elected at the primary election … ${PRIMARY}`,
    },
    {
      id: 'in-2022-republican-precinct-committee-contests',
      office: REPUBLICAN_PRECINCT_COMMITTEEMAN,
      year: 2022,
      expect: [],
      quote: 'NOTE: Republican precinct committeeman is on the ballot in the 2024 primary.',
    },
  ],
  cases: [
    {
      id: 'in-2022-primary-democraticPrecinctCommitteeman',
      office: DEMOCRATIC_PRECINCT_COMMITTEEMAN,
      contest: { date: '2022-05-03', kind: 'primary', party: 'democratic' },
      expect: [
        { track: 'party_primary', opensOn: '2022-01-05', closesOn: '2022-02-04', closesTime: '12:00' },
      ],
      quote: `${FIRST_DAY} … ${DEADLINE} … ${PRIMARY}`,
    },
  ],
};
