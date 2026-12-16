// The State Election Board's 2026 district attorney packet: the same period and election days, for
// the district attorneys (19 O.S. §§ 215.1, 215.20).
import type { RulesFixture } from '../../../types.ts';
import { PACKET_2026_DISTRICT_ATTORNEY, electedYear, filerCases } from './calendars.ts';
import { DISTRICT_ATTORNEY_14 } from './offices.ts';

const DATES = 'Election Day Election Day Tuesday, June 16 Tuesday, August 25 Election Day 7 A.M. – 7 P.M. 7 A.M. – 7 P.M. Tuesday, November 3';
const FILING = 'Candidate Filing Period Wednesday, April 1, 8 A.M. – 5 P.M. Thursday, April 2, 8 A.M. – 5 P.M. Friday, April 3, 8 A.M. – 5 P.M.';
const FEE = 'State Treasurer $1,000 District Attorney $500';
const PRIMARY_WITHDRAWAL = 'A candidate may withdraw from the Primary Election by filing a written notice with the Secretary of the State Election Board before 5 p.m. on the second business day following the close of the filing period – Tuesday, April 7, 2026';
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
  source: PACKET_2026_DISTRICT_ATTORNEY,
  contests: [
    {
      id: 'ok-2026-district-attorney-14-contests',
      office: DISTRICT_ATTORNEY_14,
      year: 2026,
      expect: electedYear('2026-06-16', '2026-08-25', '2026-11-03'),
      quote: DATES,
    },
  ],
  cases: [
    ...filerCases('ok-2026-district-attorney-14', DISTRICT_ATTORNEY_14, PUBLISHED, {
      primary: `${FILING} ${FEE} ${PRIMARY_WITHDRAWAL}`,
      general: `${FILING} ${FEE} ${GENERAL_WITHDRAWAL}`,
    }),
  ],
};
