// The State Election Board's 2026 county officer packet: the filing period from 8 a.m. April 1 to
// 5 p.m. April 3, 2026, the June 16 primary, the August 25 runoff primary and the November 3
// general election, for the county treasurer and assessor (19 O.S. § 131(B)).
import type { RulesFixture } from '../../../types.ts';
import { PACKET_2026_COUNTY, electedYear, filerCases } from './calendars.ts';
import { OKLAHOMA_COUNTY_ASSESSOR, OKLAHOMA_COUNTY_TREASURER } from './offices.ts';

const DATES = 'Election Day Election Day Tuesday, June 16 Tuesday, August 25 7 A.M. – 7 P.M. 7 A.M. – 7 P.M. Election Day Tuesday, November 3';
const FILING = 'Candidate Filing Period Wednesday, April 1, 8 A.M. – 5 P.M. Thursday, April 2, 8 A.M. – 5 P.M. Friday, April 3, 8 A.M. – 5 P.M.';
const FEE = 'The nonrefundable filing fee is $300.';
const PRIMARY_WITHDRAWAL = 'A candidate may withdraw from the Primary Election by filing a written notice with the Secretary of the County Election Board before 5 p.m. on the second business day following the close of the filing period – Tuesday, April 7, 2026';
const GENERAL_WITHDRAWAL = 'A candidate may withdraw from the General Election by filing a written notice before 5 p.m. on the Friday following the Runoff Primary Election – August 28, 2026';
const PUBLISHED = {
  year: 2026,
  primary: '2026-06-16',
  runoff: '2026-08-25',
  general: '2026-11-03',
  opensOn: '2026-04-01',
  closesOn: '2026-04-03',
  primaryWithdrawal: '2026-04-07',
  generalWithdrawal: '2026-08-28',
} as const;

export const fixture: RulesFixture = {
  state: 'OK',
  source: PACKET_2026_COUNTY,
  contests: [
    {
      id: 'ok-2026-oklahoma-county-treasurer-contests',
      office: OKLAHOMA_COUNTY_TREASURER,
      year: 2026,
      expect: electedYear('2026-06-16', '2026-08-25', '2026-11-03'),
      quote: DATES,
    },
    {
      id: 'ok-2026-oklahoma-county-assessor-contests',
      office: OKLAHOMA_COUNTY_ASSESSOR,
      year: 2026,
      expect: electedYear('2026-06-16', '2026-08-25', '2026-11-03'),
      quote: DATES,
    },
  ],
  cases: [
    ...filerCases('ok-2026-oklahoma-county-treasurer', OKLAHOMA_COUNTY_TREASURER, PUBLISHED, {
      primary: `${FILING} ${FEE} ${PRIMARY_WITHDRAWAL}`,
      general: `${FILING} ${FEE} ${GENERAL_WITHDRAWAL}`,
    }),
    ...filerCases('ok-2026-oklahoma-county-assessor', OKLAHOMA_COUNTY_ASSESSOR, PUBLISHED, {
      primary: `${FILING} ${FEE} ${PRIMARY_WITHDRAWAL}`,
      general: `${FILING} ${FEE} ${GENERAL_WITHDRAWAL}`,
    }),
  ],
};
