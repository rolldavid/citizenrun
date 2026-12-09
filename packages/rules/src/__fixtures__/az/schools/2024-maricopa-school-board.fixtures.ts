// The Maricopa County School Superintendent's governing board elections page for the November 5,
// 2024 general election (a Wayback Machine copy of its own page, D-955).
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

const WINDOW =
  'The candidate filing period for the November 5, 2024 General Election begins Saturday, June 8, 2024 and ends on Monday, July 8, 2024 at 5:00 PM.';
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title:
      'Maricopa County School Superintendent, Governing Board Elections, 2024 (web.archive.org capture 20240806013656)',
    url: 'https://schoolsup.org/governing-board-elections',
    retrievedOn: '2026-12-08',
    sha256: 'accc6f33ef7f11568bb0841ede71131a167e6aab5d927d45d418a108368b503d',
  },
  contests: [
    {
      id: 'az-2024-school-board',
      office: SCHOOL_BOARD,
      year: 2024,
      expect: [GENERAL],
      quote: WINDOW,
    },
  ],
  cases: [
    {
      id: 'az-2024-school-board-nomination',
      office: SCHOOL_BOARD,
      contest: GENERAL,
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2024-06-08',
          closesOn: '2024-07-08',
          closesTime: '17:00',
        },
      ],
      quote: WINDOW,
    },
    {
      id: 'az-2024-school-board-write-in',
      office: SCHOOL_BOARD,
      contest: GENERAL,
      expect: [
        { track: 'write_in', opensOn: '2024-06-08', closesOn: '2024-07-22', closesTime: '17:00' },
      ],
      quote:
        'A write-in candidate must file the following original document with our office NO EARLIER THAN June 8, 2024 at 8:00 AM and No LATER THAN 5:00 PM on July 22, 2024 (ARS 16-312 and 16-410):',
    },
  ],
};
