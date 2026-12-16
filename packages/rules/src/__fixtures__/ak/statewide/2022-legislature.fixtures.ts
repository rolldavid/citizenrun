import type { RulesFixture } from '../../../types.ts';
import {
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  REPRESENTATIVE,
  SOURCE_2022_LEGISLATURE,
  US_REPRESENTATIVE,
  US_SENATOR,
  cases,
  contestsOf,
  cycle,
} from './offices.ts';

// The Division of Elections' 2022 packet for State Senator or Representative: the declaration by
// 5:00 p.m. on Wednesday, 1 June 2022, the withdrawal by 25 June, the top-four primary on 16 August
// and the general on 8 November. Its "2022 IMPORTANT DATES" give the two election days of every
// office on the ballot.
const QUOTE_DAYS =
  'Tues., 08/16/22 PRIMARY ELECTION DAY. AS 15.25.020 | Tues., 11/08/22 GENERAL ELECTION DAY. AS 15.15.020';
const QUOTE_DECLARATION =
  'File completed forms no later than 5:00 p.m. on the filing deadline, Wednesday, JUNE 1, 2022. | Sat., 06/25/22 Last day for candidates to withdraw their names from Primary Election ballot. AS 15.25.055';

export const fixture: RulesFixture = {
  state: 'AK',
  source: SOURCE_2022_LEGISLATURE,
  contests: contestsOf(
    2022,
    [
      ['governor', GOVERNOR],
      ['lieutenant-governor', LIEUTENANT_GOVERNOR],
      ['house', REPRESENTATIVE],
      ['us-house', US_REPRESENTATIVE],
      ['us-senate', US_SENATOR],
    ],
    cycle('2022-08-16', '2022-11-08'),
    QUOTE_DAYS,
  ),
  cases: cases(
    2022,
    { date: '2022-08-16', kind: 'primary', party: null },
    [['house', REPRESENTATIVE]],
    'declaration',
    {
      track: 'nonpartisan',
      closesOn: '2022-06-01',
      closesTime: '17:00',
      withdrawalDeadline: '2022-06-25',
    },
    QUOTE_DECLARATION,
  ),
};
