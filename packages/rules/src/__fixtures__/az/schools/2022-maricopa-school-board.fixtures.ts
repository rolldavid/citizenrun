// The Maricopa County School Superintendent's governing board elections page for the November 8,
// 2022 general election (a Wayback Machine copy of its own page, D-955): the nomination paper
// window and the write-in deadline of an election the board of supervisors may cancel.
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

const WINDOW =
  'The candidate filing period for the November 8, 2022 election begins Saturday, June 11, 2022 at 8:00 a.m. and ends on Monday, July 11, 2022 at 5:00 p.m.';
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title:
      'Maricopa County School Superintendent, Governing Board Elections, 2022 (web.archive.org capture 20220817042033)',
    url: 'https://schoolsup.org/governing-board-elections',
    retrievedOn: '2026-12-08',
    sha256: '64e3ee8a8e6b8572e7e4b5ec3a8b92b1bffff83ac07995cf60b244bb6c9b85e0',
  },
  contests: [
    {
      id: 'az-2022-school-board',
      office: SCHOOL_BOARD,
      year: 2022,
      expect: [GENERAL],
      quote: WINDOW,
    },
  ],
  cases: [
    {
      id: 'az-2022-school-board-nomination',
      office: SCHOOL_BOARD,
      contest: GENERAL,
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2022-06-11',
          closesOn: '2022-07-11',
          closesTime: '17:00',
        },
      ],
      quote: WINDOW,
    },
    {
      // The page opens write-in filing on Monday, June 13; the newer pages open it on the 150th
      // day as it falls (D-962), so only the deadline is this year's case.
      id: 'az-2022-school-board-write-in',
      office: SCHOOL_BOARD,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2022-07-25', closesTime: '17:00' }],
      quote:
        'A write-in candidate must file the following original document with our office NO EARLIER THAN June 13, 2022 at 8:00 a.m. and No LATER THAN 5:00 p.m. on July 25, 2022 (ARS 16-312 and 16-410):',
    },
  ],
};
