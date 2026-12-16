// A statute case (D-967, D-969) for the fire protection district election of 2027, the rule's first
// roll, worked by hand from 19 O.S. § 901.5(E) and 26 O.S. § 3-101(C); no 2027 calendar of fire
// district elections is published. July 4, 2027 is a Sunday, so the first Monday after it is July
// 5, the day Independence Day is observed (25 O.S. § 82.1(A); 5 U.S.C. 6103(b)): that day of the
// period moves to the next business day, Tuesday July 6, and the period still closes on the next
// succeeding Wednesday, July 7; the Friday after is July 9. 2027 holds no General Election, so the
// election is the second Tuesday in November: November 9 (Tuesdays November 2 and 9), not a holiday.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { FIRE_DIRECTOR } from './offices.ts';
import { FIRE_STATUTE_QUOTE, TITLE_19 } from './statute.ts';

const cases: readonly StatuteCase[] = [
  {
    id: 'ok-2027-fire-statute',
    office: FIRE_DIRECTOR,
    contest: { date: '2027-11-09', kind: 'general', party: null },
    expect: [
      {
        track: 'nonpartisan',
        opensOn: '2027-07-06',
        closesOn: '2027-07-07',
        closesTime: '17:00',
        withdrawalDeadline: '2027-07-09',
      },
    ],
    quote: FIRE_STATUTE_QUOTE,
    statute_case: true,
  },
];

export const fixture: RulesFixture = { state: 'OK', source: TITLE_19, contests: [], cases };
