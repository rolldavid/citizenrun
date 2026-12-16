// Statute cases (D-967, D-969) for the Superintendent of Public Instruction's 2032 election, worked
// by hand from N.D.C.C. 16.1-11-01, 16.1-11-06(1), 16.1-11-12(3), 16.1-11-15 and 1-03-05; no
// calendar for 2032 is published, and the 2028 window is not written. The primary is the second
// Tuesday in June, 8 June 2032 (1 June is a Tuesday); the sixty-fourth day before is Monday 5 April;
// January 1, 2032 is a Thursday and New Year's Day, so filing opens on Friday 2 January; the
// forty-eight hours after the deadline end on Wednesday 7 April.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { CODE_16_1_11 } from './calendars.ts';
import { SUPERINTENDENT } from './offices.ts';

const PETITION =
  '1. Every candidate for United States senator, United States representative, a state office, including the office of state senator or state representative, and judges of the supreme and district courts shall present to the secretary of state, between the first date candidates may begin circulating nominating petitions according to this chapter and before four p.m. of the sixty-fourth day before any primary election, either:';

const cases: readonly StatuteCase[] = [
  {
    id: 'nd-2032-primary-superintendent-petition-statute',
    office: SUPERINTENDENT,
    contest: { date: '2032-06-08', kind: 'primary', party: null },
    expect: [
      {
        track: 'nonpartisan',
        opensOn: '2032-01-02',
        closesOn: '2032-04-05',
        closesTime: '16:00',
        petitionOpens: '2032-01-01',
        petitionDue: '2032-04-05',
        withdrawalDeadline: '2032-04-07',
      },
    ],
    quote: PETITION,
    statute_case: true,
  },
];

export const fixture: RulesFixture = {
  state: 'ND',
  source: CODE_16_1_11,
  contests: [],
  cases,
};
