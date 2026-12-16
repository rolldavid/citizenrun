// Statute cases (D-967, D-969) for the State Superintendent of Public Instruction's 2030 cycle,
// worked by hand from 26 O.S. §§ 1-101, 1-102, 5-110 and 5-115; no calendar for 2030 is published.
// April 1, 2030 is a Monday, so the first Wednesday of April is April 3 and the next succeeding
// Friday April 5; the second business day after it is Tuesday April 9. June 1, 2030 is a Saturday,
// so the third Tuesday in June is June 18. November 4 is the first Monday, so the general election
// is Tuesday November 5.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { SUPERINTENDENT } from './offices.ts';

const FILING =
  'Declarations of Candidacy provided herein must be filed with the secretary of the appropriate election board no earlier than 8:00 a.m. on the first Wednesday of April of any even-numbered year and no later than 5:00 p.m. on the next succeeding Friday.';

const cases: readonly StatuteCase[] = [
  {
    id: 'ok-2030-superintendent-primary-statute',
    office: SUPERINTENDENT,
    contest: { date: '2030-06-18', kind: 'primary', party: 'republican' },
    expect: [
      {
        track: 'party_primary',
        opensOn: '2030-04-03',
        closesOn: '2030-04-05',
        closesTime: '17:00',
        withdrawalDeadline: '2030-04-09',
      },
    ],
    quote: `${FILING} … A Primary Election shall be held on the third Tuesday in June of each even-numbered year … shall be filed on or before 5:00 p.m. on the second business day following the close of the filing period prescribed by law.`,
    statute_case: true,
  },
  {
    id: 'ok-2030-superintendent-independent-statute',
    office: SUPERINTENDENT,
    contest: { date: '2030-11-05', kind: 'general', party: null },
    expect: [
      { track: 'independent', opensOn: '2030-04-03', closesOn: '2030-04-05', closesTime: '17:00' },
    ],
    quote: `${FILING} … On the first Tuesday succeeding the first Monday of November`,
    statute_case: true,
  },
];

export const fixture: RulesFixture = {
  state: 'OK',
  source: {
    title: 'Oklahoma Statutes, Title 26. Elections (Oklahoma Legislature, updated November 12, 2026)',
    url: 'https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os26.pdf',
    retrievedOn: '2026-12-14',
    sha256: '4a6fd1d06be3e459d4630e477ace1253bc4ea28ba7bff56a00321a46fcf85f27',
  },
  contests: [],
  cases,
};
