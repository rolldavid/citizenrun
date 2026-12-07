// The roll declarations of Colorado's counties rules (PIPE-rules-fixtures rule 5), one per track
// set and track the fixtures exercise.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';

const TRACK_SET = 'co_county_partisan';

export const CO_COUNTIES_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'co.co_county_partisan.party_primary',
    trackSet: TRACK_SET,
    track: 'party_primary',
    rolled: {
      published: false,
      fields: [
        { field: 'closesOn', weekday: null },
        { field: 'petitionDue', weekday: null },
      ],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      // The first business day of 2038 is Monday January 4 (January 1 is New Year's Day); its 75th
      // day after is Saturday March 20, later than the third Tuesday in March (March 16), and the
      // filing moves to Monday March 22 (1-4-801(5)(a), 1-1-106(4)). In 2030 to 2036 the later
      // date is a weekday.
      rollCase: { year: 2038, field: 'closesOn', unrolled: '2038-03-20', expected: '2038-03-22' },
      reason:
        "Until August 6, 2024 the petition was due on the third Tuesday in March, which no holiday reaches (2022 and 2024 published). Since H.B. 24-1067 it is due on that Tuesday or the 75th day after the first business day in January, whichever is later; the 75th day's weekday varies and can be a Saturday, which 1-1-106(4) moves to the next business day, but no published calendar (2026) shows the later date on a weekend.",
    },
  },
  {
    id: 'co.co_county_partisan.independent',
    trackSet: TRACK_SET,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The petition opens 173 days and closes 117 days before the general election, the Tuesday after the first Monday in November (1-4-802(1)(d)(I), (1)(f)(I)): always a Thursday from May 13 to 19 and a Thursday from July 8 to 14, dates no legal holiday reaches.',
    },
  },
  {
    // County-office dates published for 2022 (the Elbert County packet), 2024 and 2026.
    id: 'co.co_county_partisan.write_in',
    trackSet: TRACK_SET,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The affidavit is due 67 days before the primary, the last Tuesday in June, and 110 days before the general election (1-4-1102(1)): always a Friday from April 18 to 24 or a Thursday from July 15 to 21, dates no legal holiday reaches.',
    },
  },
];
