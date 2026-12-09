// The write-in nomination paper for the November 5, 2024 general election, from the Maricopa
// County School Superintendent's own page as a Wayback Machine capture keeps it (D-955): 5:00 p.m.
// on the 106th day before the election (16-312(B)(2), 16-410).
import type { RulesFixture } from '../../../types.ts';
import { FIRE_BOARD_MEMBER } from './offices.ts';

const WRITE_IN =
  'A write-in candidate must file the following original document with our office NO EARLIER THAN June 8, 2024 at 8:00 AM and No LATER THAN 5:00 PM on July 22, 2024 (ARS 16-312 and 16-410):';

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title:
      'Maricopa County School Superintendent, Governing Board Elections & Candidate Info (web.archive.org capture 20240806013656)',
    url: 'https://schoolsup.org/governing-board-elections',
    retrievedOn: '2026-12-09',
    sha256: 'ddbaaaa0baae844ae0f8d79657a50e6e3b75fca4e6b6af4c7eda55429c65b341',
  },
  contests: [],
  cases: [
    {
      id: 'az-2024-write-in-fireBoardMember',
      office: FIRE_BOARD_MEMBER,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        { track: 'write_in', opensOn: '2024-06-08', closesOn: '2024-07-22', closesTime: '17:00' },
      ],
      quote: WRITE_IN,
    },
  ],
};
