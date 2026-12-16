// The State Election Board's 2024 court clerk and county clerk packet: the filing period from 8 a.m.
// April 3 to 5 p.m. April 5, 2024, the June 18 primary, the August 27 runoff primary and the
// November 5 general election (19 O.S. § 131(A)).
import type { RulesFixture } from '../../../types.ts';
import { PACKET_2024_CLERKS, electedYear, filerCases } from './calendars.ts';
import { OKLAHOMA_COUNTY_CLERK, OKLAHOMA_COUNTY_COURT_CLERK } from './offices.ts';

const DATES = 'Election Day Election Day Tuesday, June 18 Tuesday, August 27 7 A.M. – 7 P.M. 7 A.M. – 7 P.M. Election Day Tuesday, November 5';
const FILING = 'Candidate Filing Period Wednesday, April 3, 8 A.M. – 5 P.M. Thursday, April 4, 8 A.M. – 5 P.M. Friday, April 5, 8 A.M. – 5 P.M.';
const FEE = 'Filing Fee for Court Clerk or County Clerk: $300.00';
const PRIMARY_WITHDRAWAL = 'A candidate may withdraw from the Primary Election by filing a written notice with the Secretary of the County Election Board before 5 p.m. on the second business day following the close of the filing period – Tuesday, April 9, 2024';
const GENERAL_WITHDRAWAL = 'A candidate may withdraw from the General Election by filing a written notice before 5 p.m. on the Friday following the Runoff Primary Election – August 30, 2024';
const PUBLISHED = {
  year: 2024,
  primary: '2024-06-18',
  runoff: '2024-08-27',
  general: '2024-11-05',
  opensOn: '2024-04-03',
  closesOn: '2024-04-05',
  primaryWithdrawal: '2024-04-09',
  generalWithdrawal: '2024-08-30',
} as const;

export const fixture: RulesFixture = {
  state: 'OK',
  source: PACKET_2024_CLERKS,
  contests: [
    {
      id: 'ok-2024-oklahoma-county-clerk-contests',
      office: OKLAHOMA_COUNTY_CLERK,
      year: 2024,
      expect: electedYear('2024-06-18', '2024-08-27', '2024-11-05'),
      quote: DATES,
    },
    {
      id: 'ok-2024-oklahoma-county-court-clerk-contests',
      office: OKLAHOMA_COUNTY_COURT_CLERK,
      year: 2024,
      expect: electedYear('2024-06-18', '2024-08-27', '2024-11-05'),
      quote: DATES,
    },
  ],
  cases: [
    ...filerCases('ok-2024-oklahoma-county-clerk', OKLAHOMA_COUNTY_CLERK, PUBLISHED, {
      primary: `${FILING} ${FEE} ${PRIMARY_WITHDRAWAL}`,
      general: `${FILING} ${FEE} ${GENERAL_WITHDRAWAL}`,
    }),
    ...filerCases('ok-2024-oklahoma-county-court-clerk', OKLAHOMA_COUNTY_COURT_CLERK, PUBLISHED, {
      primary: `${FILING} ${FEE} ${PRIMARY_WITHDRAWAL}`,
      general: `${FILING} ${FEE} ${GENERAL_WITHDRAWAL}`,
    }),
  ],
};
