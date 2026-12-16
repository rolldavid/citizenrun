// The State Election Board's 2024 State Senator filing packet: the general election of November 5,
// 2024, at which the retention questions of the seats whose terms end are put. No district judge or
// associate district judge is elected in 2024.
import type { RulesFixture } from '../../../types.ts';
import { PACKET_2024_STATE_SENATOR, retentionContest } from './calendars.ts';
import { CIVIL_APPEALS_5_1, CRIMINAL_APPEALS_4, SUPREME_COURT_3 } from './offices.ts';

const GENERAL =
  'General Election Early Voting Wednesday, October 30 8 A.M. – 6 P.M. Thursday, October 31 8 A.M. – 6 P.M. Friday, November 1 8 A.M. – 6 P.M. Saturday, November 2 8 A.M. – 2 P.M. Election Day Tuesday, November 5';

export const fixture: RulesFixture = {
  state: 'OK',
  source: PACKET_2024_STATE_SENATOR,
  contests: [
    retentionContest('ok-2024-supreme-court-3-retention', SUPREME_COURT_3, '2024-11-05', GENERAL),
    retentionContest(
      'ok-2024-criminal-appeals-4-retention',
      CRIMINAL_APPEALS_4,
      '2024-11-05',
      GENERAL,
    ),
    retentionContest(
      'ok-2024-civil-appeals-5-1-retention',
      CIVIL_APPEALS_5_1,
      '2024-11-05',
      GENERAL,
    ),
  ],
  cases: [],
};
