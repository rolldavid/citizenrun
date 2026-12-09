// Every fixture of Arizona's school and education family, in file-name order (PIPE-rules-fixtures
// rule 1), and the declaration of each rule they exercise (PIPE-rules-fixtures rule 5).
import { MONDAY } from '../../../dates.ts';
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as greenlee2022 } from './2022-greenlee-calendar.fixtures.ts';
import { fixture as maricopa2022 } from './2022-maricopa-school-board.fixtures.ts';
import { fixture as greenlee2024 } from './2024-greenlee-calendar.fixtures.ts';
import { fixture as maricopa2024 } from './2024-maricopa-school-board.fixtures.ts';
import { fixture as greenlee2026 } from './2026-greenlee-calendar.fixtures.ts';
import { fixture as maricopa2026 } from './2026-maricopa-school-board.fixtures.ts';

export const AZ_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  greenlee2022,
  maricopa2022,
  greenlee2024,
  maricopa2024,
  greenlee2026,
  maricopa2026,
];

/** One declaration per (track set, track) pair the fixtures exercise. */
export const AZ_SCHOOLS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'az.az_school_board.nonpartisan',
    trackSet: 'az_school_board',
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: MONDAY }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      // 2032: the 120th day before Tuesday 2 November is Monday 5 July, the day Independence Day
      // (Sunday 4 July) is observed (1-301(B)); 1-243(A) excludes it and 1-303 moves the filing to
      // Tuesday 6 July.
      rollCase: { year: 2032, field: 'closesOn', unrolled: '2032-07-05', expected: '2032-07-06' },
      reason:
        'The nomination paper is due on the 120th day before a Tuesday general election held from 2 to 8 November, a Monday from 5 to 11 July; the 2022, 2024 and 2026 calendars show it unmoved, and an observed Independence Day first meets it in 2032.',
    },
  },
  {
    id: 'az.az_school_board.write_in',
    trackSet: 'az_school_board',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The write-in nomination paper of a cancelable election is due on the 106th day before a Tuesday general election held from 2 to 8 November, a Monday from 19 to 25 July; no holiday of 1-301 or of the federal list falls on those days.',
    },
  },
  {
    id: 'az.az_school_partisan.party_primary',
    trackSet: 'az_school_partisan',
    track: 'party_primary',
    // The 150th day before the 21 July 2026 primary is Saturday 21 February; the calendar opens the
    // window on Monday 23 February.
    rolled: {
      caseId: 'az-2026-state-superintendent-primary',
      field: 'opensOn',
      unrolled: '2026-02-21',
      direction: 'next_business_day',
    },
  },
  {
    id: 'az.az_school_partisan.independent',
    trackSet: 'az_school_partisan',
    track: 'independent',
    rolled: {
      caseId: 'az-2026-state-superintendent-general',
      field: 'opensOn',
      unrolled: '2026-02-21',
      direction: 'next_business_day',
    },
  },
  {
    id: 'az.az_school_partisan.write_in',
    trackSet: 'az_school_partisan',
    track: 'write_in',
    rolled: {
      caseId: 'az-2026-state-superintendent-primary',
      field: 'opensOn',
      unrolled: '2026-02-21',
      direction: 'next_business_day',
    },
  },
];
