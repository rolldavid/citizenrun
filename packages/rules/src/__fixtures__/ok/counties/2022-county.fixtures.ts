// The State Election Board's 2022 county candidate filing packet: the filing period from 8 a.m.
// April 13 to 5 p.m. April 15, 2022, the June 28 primary, the August 23 runoff primary and the
// November 8 general election, for the county treasurer and assessor (19 O.S. § 131(B)).
import type { RulesFixture } from '../../../types.ts';
import { PACKET_2022_COUNTY, electedYear, filerCases } from './calendars.ts';
import { OKLAHOMA_COUNTY_ASSESSOR, OKLAHOMA_COUNTY_TREASURER } from './offices.ts';

const DATES = 'Election Day Election Day Tuesday, June 28 Tuesday, August 23 7 A.M. – 7 P.M. 7 A.M. – 7 P.M. Election Day Tuesday, November 8';
const FILING = 'Candidate Filing Period Wednesday, April 13, 8 A.M. – 5 P.M. Thursday, April 14, 8 A.M. – 5 P.M. Friday, April 15, 8 A.M. – 5 P.M.';
const FEE = 'The nonrefundable filing fee for offices filed with the Secretary of the County Election Board is $300.';
const PRIMARY_WITHDRAWAL = 'A candidate may withdraw from the Primary Election by filing a written notice with the Secretary of the County Election Board before 5 p.m. on the second business day following the close of the filing period – Tuesday, April 19, 2022';
const GENERAL_WITHDRAWAL = 'A candidate may withdraw from the General Election by filing a written notice before 5 p.m. on the Friday following the Runoff Primary Election – August 26, 2022';
const PUBLISHED = {
  year: 2022,
  primary: '2022-06-28',
  runoff: '2022-08-23',
  general: '2022-11-08',
  opensOn: '2022-04-13',
  closesOn: '2022-04-15',
  primaryWithdrawal: '2022-04-19',
  generalWithdrawal: '2022-08-26',
} as const;

export const fixture: RulesFixture = {
  state: 'OK',
  source: PACKET_2022_COUNTY,
  contests: [
    {
      id: 'ok-2022-oklahoma-county-treasurer-contests',
      office: OKLAHOMA_COUNTY_TREASURER,
      year: 2022,
      expect: electedYear('2022-06-28', '2022-08-23', '2022-11-08'),
      quote: DATES,
    },
    {
      id: 'ok-2022-oklahoma-county-assessor-contests',
      office: OKLAHOMA_COUNTY_ASSESSOR,
      year: 2022,
      expect: electedYear('2022-06-28', '2022-08-23', '2022-11-08'),
      quote: DATES,
    },
  ],
  cases: [
    ...filerCases('ok-2022-oklahoma-county-treasurer', OKLAHOMA_COUNTY_TREASURER, PUBLISHED, {
      primary: `${FILING} ${FEE} ${PRIMARY_WITHDRAWAL}`,
      general: `${FILING} ${FEE} ${GENERAL_WITHDRAWAL}`,
    }),
    ...filerCases('ok-2022-oklahoma-county-assessor', OKLAHOMA_COUNTY_ASSESSOR, PUBLISHED, {
      primary: `${FILING} ${FEE} ${PRIMARY_WITHDRAWAL}`,
      general: `${FILING} ${FEE} ${GENERAL_WITHDRAWAL}`,
    }),
  ],
};
