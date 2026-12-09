// The write-in nomination paper for the November 8, 2022 general election, from the Maricopa
// County School Superintendent's own page as a Wayback Machine capture keeps it (D-955): 5:00 p.m.
// on the 106th day before the election (16-312(B)(2), 16-410). The page opens the paper on June 13,
// the Monday after the 150th day, so the case states only the deadline.
import type { RulesFixture } from '../../../types.ts';
import { FIRE_BOARD_MEMBER } from './offices.ts';

const WRITE_IN =
  'A write-in candidate must file the following original document with our office NO EARLIER THAN June 13, 2022 at 8:00 a.m. and No LATER THAN 5:00 p.m. on July 25, 2022 (ARS 16-312 and 16-410):';

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title:
      'Maricopa County School Superintendent, Governing Board Elections & Candidate Info (web.archive.org capture 20220817042033)',
    url: 'https://schoolsup.org/governing-board-elections',
    retrievedOn: '2026-12-09',
    sha256: '9cdc6c78923b951fb26501304eabf6a88c283e7f3da4201dc0dd4c817ea7a32e',
  },
  contests: [],
  cases: [
    {
      id: 'az-2022-write-in-fireBoardMember',
      office: FIRE_BOARD_MEMBER,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2022-07-25', closesTime: '17:00' }],
      quote: WRITE_IN,
    },
  ],
};
