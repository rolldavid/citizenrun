// The State Election Board's 2026 district judge filing packet: the April 1 to 3 filing period, the
// primary of June 16 and the general election of November 3, 2026, at which the retention questions
// of the seats whose terms end are put.
import type { RulesFixture } from '../../../types.ts';
import {
  PACKET_2026_DISTRICT_JUDGE,
  districtCourtYear,
  filerCase,
  retentionContest,
} from './calendars.ts';
import {
  CIVIL_APPEALS_1_1,
  CRIMINAL_APPEALS_2,
  DISTRICT_14_OFFICE_1,
  DISTRICT_7_OFFICE_5,
  SUPREME_COURT_1,
} from './offices.ts';

const FILING =
  'Candidate Filing Period Wednesday, April 1, 8 A.M. – 5 P.M. Thursday, April 2, 8 A.M. – 5 P.M. Friday, April 3, 8 A.M. – 5 P.M.';
const WITHDRAWAL =
  'A candidate may withdraw from the Primary Election by filing a written notice with the Secretary of the State Election Board before 5 p.m. on the second business day following the close of the filing period – Tuesday, April 7, 2026.';
const PRIMARY_DAY = 'Election Day Tuesday, June 16 7 A.M. – 7 P.M.';
const GENERAL = 'General Election Early Voting Wednesday, October 28';
const GENERAL_DAY = 'Election Day Tuesday, November 3 7 A.M. – 7 P.M.';
const PUBLISHED = {
  primary: '2026-06-16',
  opensOn: '2026-04-01',
  closesOn: '2026-04-03',
  withdrawal: '2026-04-07',
  closesTime: '17:00',
} as const;

export const fixture: RulesFixture = {
  state: 'OK',
  source: PACKET_2026_DISTRICT_JUDGE,
  contests: [
    {
      id: 'ok-2026-district-judge-14-1-contests',
      office: DISTRICT_14_OFFICE_1,
      year: 2026,
      expect: districtCourtYear('2026-06-16', '2026-11-03'),
      quote: `${PRIMARY_DAY} ${GENERAL} ${GENERAL_DAY}`,
    },
    {
      id: 'ok-2026-district-judge-7-5-contests',
      office: DISTRICT_7_OFFICE_5,
      year: 2026,
      expect: districtCourtYear('2026-06-16', '2026-11-03'),
      quote: `${PRIMARY_DAY} ${GENERAL} ${GENERAL_DAY}`,
    },
    retentionContest(
      'ok-2026-supreme-court-1-retention',
      SUPREME_COURT_1,
      '2026-11-03',
      `${GENERAL} ${GENERAL_DAY}`,
    ),
    retentionContest(
      'ok-2026-criminal-appeals-2-retention',
      CRIMINAL_APPEALS_2,
      '2026-11-03',
      `${GENERAL} ${GENERAL_DAY}`,
    ),
    retentionContest(
      'ok-2026-civil-appeals-1-1-retention',
      CIVIL_APPEALS_1_1,
      '2026-11-03',
      `${GENERAL} ${GENERAL_DAY}`,
    ),
  ],
  cases: [
    filerCase(
      'ok-2026-district-judge-14-1-primary',
      DISTRICT_14_OFFICE_1,
      PUBLISHED,
      `${FILING} ${WITHDRAWAL}`,
    ),
    filerCase(
      'ok-2026-district-judge-7-5-primary',
      DISTRICT_7_OFFICE_5,
      PUBLISHED,
      `${FILING} ${WITHDRAWAL}`,
    ),
  ],
};
