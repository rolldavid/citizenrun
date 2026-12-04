// The November 3, 2026 school district general election: affidavits 112 to 98 days before it in a district with no primary (205A.06, subd. 1a, from 2026).
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

const NOTICE =
  'NOTICE IS HEREBY GIVEN that the period for filing affidavits of candidacy for the office of school board member of Independent School District No. 659 shall begin on Tuesday, July 14, 2026, and shall close at 5:00 o’clock p.m. on Tuesday, July 28, 2026.';
const ELECTION = 'The general election shall be held on Tuesday, November 3, 2026.';

export const fixture: RulesFixture = {
  state: 'MN',
  source: {
    title:
      'Northfield Public Schools (ISD 659): Notice of Filing Dates for Election to the School Board',
    url: 'https://northfieldschools.org/2026/06/notice-of-filing-dates-for-election-to-the-school-board-2/',
    retrievedOn: '2026-12-04',
    sha256: '462b642cedbe51c4599abb450d7f78673563c6b35952e0d70ba7adcf8155f46c',
  },
  contests: [
    {
      id: 'mn-2026-school-general',
      office: SCHOOL_BOARD,
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'general', party: null }],
      quote: ELECTION,
    },
  ],
  cases: [
    {
      id: 'mn-2026-school-general-northfield',
      office: SCHOOL_BOARD,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2026-07-14', closesOn: '2026-07-28' }],
      quote: `${NOTICE} ${ELECTION}`,
    },
  ],
};
