// The State Election Board's 2026 associate district judge filing packet: the same period and
// election days as the district judges'.
import type { RulesFixture } from '../../../types.ts';
import { PACKET_2026_ASSOCIATE_JUDGE, districtCourtYear, filerCase } from './calendars.ts';
import { TULSA_ASSOCIATE_JUDGE } from './offices.ts';

const FILING =
  'Candidate Filing Period Wednesday, April 1, 8 A.M. – 5 P.M. Thursday, April 2, 8 A.M. – 5 P.M. Friday, April 3, 8 A.M. – 5 P.M.';
const WITHDRAWAL =
  'A candidate may withdraw from the Primary Election by filing a written notice with the Secretary of the State Election Board before 5 p.m. on the second business day following the close of the filing period – Tuesday, April 7, 2026.';
const PRIMARY_DAY = 'Election Day Tuesday, June 16 7 A.M. – 7 P.M.';
const GENERAL_DAY = 'Election Day Tuesday, November 3 7 A.M. – 7 P.M.';

export const fixture: RulesFixture = {
  state: 'OK',
  source: PACKET_2026_ASSOCIATE_JUDGE,
  contests: [
    {
      id: 'ok-2026-tulsa-associate-judge-contests',
      office: TULSA_ASSOCIATE_JUDGE,
      year: 2026,
      expect: districtCourtYear('2026-06-16', '2026-11-03'),
      quote: `${PRIMARY_DAY} ${GENERAL_DAY}`,
    },
  ],
  cases: [
    filerCase(
      'ok-2026-tulsa-associate-judge-primary',
      TULSA_ASSOCIATE_JUDGE,
      {
        primary: '2026-06-16',
        opensOn: '2026-04-01',
        closesOn: '2026-04-03',
        withdrawal: '2026-04-07',
        closesTime: '17:00',
      },
      `${FILING} ${WITHDRAWAL}`,
    ),
  ],
};
