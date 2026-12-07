// The 2025 coordinated election of the boards of education and the boards of trustees, from the
// Secretary of State's 2025 election calendar (the owner's saved copy, D-990): the August 6 and
// August 29 squares for school director candidates, and the write-in affidavit due on the 64th day
// before the election, which fell on Labor Day and moved back to Friday, August 29.
import type { RulesFixture } from '../../../types.ts';
import { COLLEGE_BOARD, SCHOOL_BOARD } from './offices.ts';

const ELECTION = { date: '2025-11-04', kind: 'general', party: null } as const;
const DAY_QUOTE =
  'Coordinated Election: November 4, 2025 … Coordinated Election (Polls open 7:00am to 7:00 p.m. First Tuesday in November)';

export const fixture: RulesFixture = {
  state: 'CO',
  source: {
    title: 'Secretary of State 2025 Election Calendar (Coordinated Election: November 4, 2025)',
    url: 'https://www.coloradosos.gov/pubs/elections/calendars/2025ElectionCalendar.pdf',
    retrievedOn: '2026-12-06',
    sha256: '4ad8d9f11e46d8eff65deebe3c679bd2cf83d33069ef9ad055623191d8e9c5e8',
  },
  contests: [
    {
      id: 'co-2025-coordinated-schoolBoard-contests',
      office: SCHOOL_BOARD,
      year: 2025,
      expect: [ELECTION],
      quote: DAY_QUOTE,
    },
    {
      id: 'co-2025-coordinated-collegeBoard-contests',
      office: COLLEGE_BOARD,
      year: 2025,
      expect: [ELECTION],
      quote: DAY_QUOTE,
    },
  ],
  cases: [
    {
      id: 'co-2025-coordinated-schoolBoard-petition',
      office: SCHOOL_BOARD,
      contest: ELECTION,
      expect: [
        {
          track: 'nonpartisan',
          petitionOpens: '2025-08-06',
          petitionDue: '2025-08-29',
          closesOn: '2025-08-29',
        },
      ],
      quote:
        '6-August (Wednesday) … First day a candidate for the office of school district director may circulate a nomination petition. (No sooner than 90 days before the election) 1-4-803(1)(b) … 29-August (Friday) … Last day for candidates for the office of school district director to file a nomination petition. (No later than 67 days before the election) 1-4-803(2)',
    },
    {
      id: 'co-2025-coordinated-schoolBoard-write-in',
      office: SCHOOL_BOARD,
      contest: ELECTION,
      expect: [{ track: 'write_in', closesOn: '2025-08-29' }],
      quote:
        '29-August (Friday) … Last day to file an affidavit of intent to run as a write-in candidate for a non-partisan coordinated election. (By close of business on the 64th day before the election) 1-4-1102(2) 1-1-106(5) … 1-September (Monday) Labor Day',
    },
  ],
};
