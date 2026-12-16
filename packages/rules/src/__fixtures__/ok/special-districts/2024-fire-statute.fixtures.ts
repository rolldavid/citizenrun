// A statute case (D-967, D-969) for the fire protection district election of 2024, worked by hand
// from 19 O.S. § 901.5(E) and 26 O.S. § 1-101; no calendar of the year's fire district elections is
// published on an election authority's host. July 4, 2024 is a Thursday, so the first Monday after
// it is July 8 and the next succeeding Wednesday July 10; the Friday after is July 12. 2024 holds a
// General Election: Tuesday November 5 (November 4 is the first Monday).
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { FIRE_DIRECTOR } from './offices.ts';
import { FIRE_STATUTE_QUOTE, TITLE_19 } from './statute.ts';

const cases: readonly StatuteCase[] = [
  {
    id: 'ok-2024-fire-statute',
    office: FIRE_DIRECTOR,
    contest: { date: '2024-11-05', kind: 'general', party: null },
    expect: [
      {
        track: 'nonpartisan',
        opensOn: '2024-07-08',
        closesOn: '2024-07-10',
        closesTime: '17:00',
        withdrawalDeadline: '2024-07-12',
      },
    ],
    quote: FIRE_STATUTE_QUOTE,
    statute_case: true,
  },
];

export const fixture: RulesFixture = { state: 'OK', source: TITLE_19, contests: [], cases };
