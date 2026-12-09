// The write-in nomination paper for the November 3, 2026 general election, as the Maricopa County
// School Superintendent publishes it for governing board elections: from the 150th day to 5:00 p.m.
// on the 106th day before the election, the deadline 16-312(B)(2) gives every election the board of
// supervisors may cancel under 16-410, title 48's special district elections among them.
import type { RulesFixture } from '../../../types.ts';
import { FIRE_BOARD_MEMBER } from './offices.ts';

const WRITE_IN =
  'A write-in candidate must file the following original document with our office NO EARLIER THAN June 6, 2026 at 8:00 AM and No LATER THAN 5:00 PM on July 20, 2026 (ARS 16-312 and 16-410).';

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title: 'Maricopa County School Superintendent, Governing Board Elections & Candidate Info',
    url: 'https://www.schoolsup.org/governing-board-elections',
    retrievedOn: '2026-12-09',
    sha256: 'efaa67325925f4ea75e6b3d889703ea1bff3053cc9bf93eaee7282556f4b28c5',
  },
  contests: [],
  cases: [
    {
      id: 'az-2026-write-in-fireBoardMember',
      office: FIRE_BOARD_MEMBER,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        { track: 'write_in', opensOn: '2026-06-06', closesOn: '2026-07-20', closesTime: '17:00' },
      ],
      quote: WRITE_IN,
    },
  ],
};
