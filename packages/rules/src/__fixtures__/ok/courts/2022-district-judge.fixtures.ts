// The State Election Board's 2022 district judge filing packet: the April 13 to 15 filing period,
// the primary of June 28 and the general election of November 8, 2022, at which the retention
// questions of the seats whose terms end are put.
import type { RulesFixture } from '../../../types.ts';
import {
  PACKET_2022_DISTRICT_JUDGE,
  districtCourtYear,
  filerCase,
  retentionContest,
} from './calendars.ts';
import {
  CIVIL_APPEALS_3_1,
  DISTRICT_21_OFFICE_1,
  DISTRICT_7_OFFICE_5,
  SUPREME_COURT_2,
} from './offices.ts';

const FILING =
  'Candidate Filing Period Wednesday, April 13, 8 A.M. – 5 P.M. Thursday, April 14, 8 A.M. – 5 P.M. Friday, April 15, 8 A.M. – 5 P.M.';
const WITHDRAWAL =
  'A candidate may withdraw from the Primary Election by filing a written notice with the Secretary of the State Election Board before 5 p.m. on the second business day following the close of the filing period – Tuesday, April 19, 2022.';
const PRIMARY_DAY = 'Election Day Tuesday, June 28 7 A.M. – 7 P.M.';
const GENERAL = 'General Election Early Voting Wednesday, November 2';
const GENERAL_DAY = 'Election Day Tuesday, November 8 7 A.M. – 7 P.M.';
const PUBLISHED = {
  primary: '2022-06-28',
  opensOn: '2022-04-13',
  closesOn: '2022-04-15',
  withdrawal: '2022-04-19',
  closesTime: '17:00',
} as const;

export const fixture: RulesFixture = {
  state: 'OK',
  source: PACKET_2022_DISTRICT_JUDGE,
  contests: [
    {
      id: 'ok-2022-district-judge-7-5-contests',
      office: DISTRICT_7_OFFICE_5,
      year: 2022,
      expect: districtCourtYear('2022-06-28', '2022-11-08'),
      quote: `${PRIMARY_DAY} ${GENERAL} ${GENERAL_DAY}`,
    },
    {
      id: 'ok-2022-district-judge-21-1-contests',
      office: DISTRICT_21_OFFICE_1,
      year: 2022,
      expect: districtCourtYear('2022-06-28', '2022-11-08'),
      quote: `${PRIMARY_DAY} ${GENERAL} ${GENERAL_DAY}`,
    },
    retentionContest(
      'ok-2022-supreme-court-2-retention',
      SUPREME_COURT_2,
      '2022-11-08',
      `${GENERAL} ${GENERAL_DAY}`,
    ),
    retentionContest(
      'ok-2022-civil-appeals-3-1-retention',
      CIVIL_APPEALS_3_1,
      '2022-11-08',
      `${GENERAL} ${GENERAL_DAY}`,
    ),
  ],
  cases: [
    filerCase(
      'ok-2022-district-judge-7-5-primary',
      DISTRICT_7_OFFICE_5,
      PUBLISHED,
      `${FILING} ${WITHDRAWAL}`,
    ),
    filerCase(
      'ok-2022-district-judge-21-1-primary',
      DISTRICT_21_OFFICE_1,
      PUBLISHED,
      `${FILING} ${WITHDRAWAL}`,
    ),
  ],
};
