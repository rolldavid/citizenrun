import type { RulesFixture } from '../../../types.ts';
import {
  GOVERNOR,
  REPRESENTATIVE,
  SENATOR_GROUP_A,
  SENATOR_GROUP_B,
  SOURCE_2024_OFFICES,
  US_REPRESENTATIVE,
  cases,
  contestsOf,
  cycle,
} from './offices.ts';

// The Division of Elections' "Offices up for election in 2024": the U.S. House seat, the ten Senate
// seats of districts B, D, F, H, J, L, N, P, R and T, every House seat, and no Governor; the
// declaration by 5:00 p.m. on Saturday, 1 June 2024, which AS 15.25.040(b) does not move (it extends
// only a Sunday or a holiday); the primary on 20 August and the general on 5 November.
const QUOTE_OFFICES =
  'OFFICES UP FOR ELECTION IN 2024 | One United States House of Representative Seat (2 Year Term) | 10 State Senate Seats B, D, F, H, J, L, N, P, R, T (4 Year Term) | 40 State House of Representatives Seats (2 Year Term)';
const QUOTE_DAYS =
  'Primary Election is Tuesday, August 20, 2024 | General Election is Tuesday, November 5, 2024';
const QUOTE_DECLARATION = 'Candidate filing deadline is 5:00 p.m., Saturday, June 1, 2024';

export const fixture: RulesFixture = {
  state: 'AK',
  source: SOURCE_2024_OFFICES,
  contests: [
    ...contestsOf(
      2024,
      [
        ['house', REPRESENTATIVE],
        ['senate-group-a', SENATOR_GROUP_A],
        ['us-house', US_REPRESENTATIVE],
      ],
      cycle('2024-08-20', '2024-11-05'),
      `${QUOTE_OFFICES} | ${QUOTE_DAYS}`,
    ),
    ...contestsOf(
      2024,
      [
        ['governor', GOVERNOR],
        ['senate-group-b', SENATOR_GROUP_B],
      ],
      [],
      QUOTE_OFFICES,
    ),
  ],
  cases: cases(
    2024,
    { date: '2024-08-20', kind: 'primary', party: null },
    [
      ['house', REPRESENTATIVE],
      ['us-house', US_REPRESENTATIVE],
    ],
    'declaration',
    { track: 'nonpartisan', closesOn: '2024-06-01', closesTime: '17:00' },
    QUOTE_DECLARATION,
  ),
};
