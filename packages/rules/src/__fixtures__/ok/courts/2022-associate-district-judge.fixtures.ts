// The State Election Board's 2022 associate district judge filing packet: the same period and
// election days as the district judges'.
import type { RulesFixture } from '../../../types.ts';
import { PACKET_2022_ASSOCIATE_JUDGE, districtCourtYear, filerCase } from './calendars.ts';
import { TULSA_ASSOCIATE_JUDGE } from './offices.ts';

const FILING =
  'Candidate Filing Period Wednesday, April 13, 8 A.M. – 5 P.M. Thursday, April 14, 8 A.M. – 5 P.M. Friday, April 15, 8 A.M. – 5 P.M.';
const WITHDRAWAL =
  'A candidate may withdraw from the Primary Election by filing a written notice with the Secretary of the State Election Board before 5 p.m. on the second business day following the close of the filing period – Tuesday, April 19, 2022.';
const DATES =
  'Election Day Tuesday, June 28 7 A.M. – 7 P.M. Last Time to File Contest of Election Friday, July 1, 5 P.M.';
const GENERAL_DAY = 'Election Day Tuesday, November 8 7 A.M. – 7 P.M.';

export const fixture: RulesFixture = {
  state: 'OK',
  source: PACKET_2022_ASSOCIATE_JUDGE,
  contests: [
    {
      id: 'ok-2022-tulsa-associate-judge-contests',
      office: TULSA_ASSOCIATE_JUDGE,
      year: 2022,
      expect: districtCourtYear('2022-06-28', '2022-11-08'),
      quote: `${DATES} ${GENERAL_DAY}`,
    },
  ],
  cases: [
    filerCase(
      'ok-2022-tulsa-associate-judge-primary',
      TULSA_ASSOCIATE_JUDGE,
      {
        primary: '2022-06-28',
        opensOn: '2022-04-13',
        closesOn: '2022-04-15',
        withdrawal: '2022-04-19',
        closesTime: '17:00',
      },
      `${FILING} ${WITHDRAWAL}`,
    ),
  ],
};
