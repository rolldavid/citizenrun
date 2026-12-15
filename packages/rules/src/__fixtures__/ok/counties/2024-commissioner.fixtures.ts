// The State Election Board's 2024 county commissioner packet: the same period and election days,
// for the commissioner of district two (19 O.S. § 131(C)).
import type { RulesFixture } from '../../../types.ts';
import { PACKET_2024_COMMISSIONER, electedYear, filerCases } from './calendars.ts';
import { TULSA_COMMISSIONER_DISTRICT_2 } from './offices.ts';

const DATES = 'Election Day Election Day Tuesday, June 18 Tuesday, August 27 Election Day 7 A.M. – 7 P.M. 7 A.M. – 7 P.M. Tuesday, November 5';
const FILING = 'Candidate Filing Period Wednesday, April 3, 8 A.M. – 5 P.M. Thursday, April 4, 8 A.M. – 5 P.M. Friday, April 5, 8 A.M. – 5 P.M.';
const FEE = 'Filing Fee for County Commissioner: $300.00';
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
  source: PACKET_2024_COMMISSIONER,
  contests: [
    {
      id: 'ok-2024-tulsa-commissioner-district-2-contests',
      office: TULSA_COMMISSIONER_DISTRICT_2,
      year: 2024,
      expect: electedYear('2024-06-18', '2024-08-27', '2024-11-05'),
      quote: DATES,
    },
  ],
  cases: [
    ...filerCases('ok-2024-tulsa-commissioner-district-2', TULSA_COMMISSIONER_DISTRICT_2, PUBLISHED, {
      primary: `${FILING} ${FEE} ${PRIMARY_WITHDRAWAL}`,
      general: `${FILING} ${FEE} ${GENERAL_WITHDRAWAL}`,
    }),
  ],
};
