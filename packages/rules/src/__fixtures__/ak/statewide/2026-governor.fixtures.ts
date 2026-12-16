import type { RulesFixture } from '../../../types.ts';
import {
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  SOURCE_2026_GOVERNOR,
  cases,
  contestsOf,
  cycle,
} from './offices.ts';

// The Division of Elections' 2026 packet for Governor and Lieutenant Governor: the joint
// declaration by 5:00 p.m. on Monday, 1 June 2026, the withdrawal by Saturday, 27 June, the
// top-four primary on 18 August and the general on 3 November.
const OFFICES = [
  ['governor', GOVERNOR],
  ['lieutenant-governor', LIEUTENANT_GOVERNOR],
] as const;
const QUOTE_DAYS =
  'Tues., 08/18/26 PRIMARY ELECTION DAY. AS 15.25.020 | Tues., 11/03/26 GENERAL ELECTION DAY. AS 15.15.020';
const QUOTE_DECLARATION =
  'File completed forms no later than 5:00 p.m. on the filing deadline, MONDAY, JUNE 1, 2026. | Sat., 06/27/26 Last day for candidates to withdraw their names from Primary Election ballot.';

export const fixture: RulesFixture = {
  state: 'AK',
  source: SOURCE_2026_GOVERNOR,
  contests: contestsOf(2026, OFFICES, cycle('2026-08-18', '2026-11-03'), QUOTE_DAYS),
  cases: cases(
    2026,
    { date: '2026-08-18', kind: 'primary', party: null },
    OFFICES,
    'declaration',
    {
      track: 'nonpartisan',
      closesOn: '2026-06-01',
      closesTime: '17:00',
      withdrawalDeadline: '2026-06-27',
    },
    QUOTE_DECLARATION,
  ),
};
