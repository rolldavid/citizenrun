// A statute case (D-967, D-969) for the fire protection district election of 2026, worked by hand
// from 19 O.S. § 901.5(E) and 26 O.S. § 1-101; no calendar of the year's fire district elections is
// published on an election authority's host. July 4, 2026 is a Saturday, so the first Monday after
// it is July 6 and the next succeeding Wednesday July 8; the Friday after is July 10. 2026 holds a
// General Election: Tuesday November 3 (November 2 is the first Monday).
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { FIRE_DIRECTOR } from './offices.ts';
import { FIRE_STATUTE_QUOTE, TITLE_19 } from './statute.ts';

const cases: readonly StatuteCase[] = [
  {
    id: 'ok-2026-fire-statute',
    office: FIRE_DIRECTOR,
    contest: { date: '2026-11-03', kind: 'general', party: null },
    expect: [
      {
        track: 'nonpartisan',
        opensOn: '2026-07-06',
        closesOn: '2026-07-08',
        closesTime: '17:00',
        withdrawalDeadline: '2026-07-10',
      },
    ],
    quote: FIRE_STATUTE_QUOTE,
    statute_case: true,
  },
];

export const fixture: RulesFixture = { state: 'OK', source: TITLE_19, contests: [], cases };
