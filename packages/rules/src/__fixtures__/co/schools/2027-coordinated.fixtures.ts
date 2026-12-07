// The 2027 coordinated election of the boards of education and the boards of trustees, from the
// Secretary of State's 2027 election calendar (the owner's saved copy, D-990): the August 4,
// August 27 and August 30 squares.
import type { RulesFixture } from '../../../types.ts';
import { COLLEGE_BOARD, SCHOOL_BOARD } from './offices.ts';

const ELECTION = { date: '2027-11-02', kind: 'general', party: null } as const;
const DAY_QUOTE =
  'Coordinated Election: November 2, 2027 … Coordinated Election (Polls open 7:00am to 7:00 p.m. First Tuesday in November)';

export const fixture: RulesFixture = {
  state: 'CO',
  source: {
    title: 'Secretary of State 2027 Election Calendar (Coordinated Election: November 2, 2027)',
    url: 'https://www.coloradosos.gov/pubs/elections/calendars/2027ElectionCalendar.pdf',
    retrievedOn: '2026-12-06',
    sha256: '5f593a23b1f1defc10c702a7c005857ce147ac305983ae0d9afff026044e0c17',
  },
  contests: [
    {
      id: 'co-2027-coordinated-schoolBoard-contests',
      office: SCHOOL_BOARD,
      year: 2027,
      expect: [ELECTION],
      quote: DAY_QUOTE,
    },
    {
      id: 'co-2027-coordinated-collegeBoard-contests',
      office: COLLEGE_BOARD,
      year: 2027,
      expect: [ELECTION],
      quote: DAY_QUOTE,
    },
  ],
  cases: [
    {
      id: 'co-2027-coordinated-schoolBoard-petition',
      office: SCHOOL_BOARD,
      contest: ELECTION,
      expect: [
        {
          track: 'nonpartisan',
          petitionOpens: '2027-08-04',
          petitionDue: '2027-08-27',
          closesOn: '2027-08-27',
        },
      ],
      quote:
        '4-August (Wednesday) … First day a candidate for the office of school district director may circulate a nomination petition. (No sooner than 90 days before the election) 1-4-803(1)(b) … 27-August (Friday) Last day for candidates for the office of school district director to file a nomination petition. (No later than 67 days before the election) 1-4-803(2)',
    },
    {
      id: 'co-2027-coordinated-schoolBoard-write-in',
      office: SCHOOL_BOARD,
      contest: ELECTION,
      expect: [{ track: 'write_in', closesOn: '2027-08-30' }],
      quote:
        '30-August (Monday) Last day to file an affidavit of intent to run as a write-in candidate for a non-partisan coordinated election. (By close of business on the 64th day before the election) 1-4-1102(2)',
    },
  ],
};
