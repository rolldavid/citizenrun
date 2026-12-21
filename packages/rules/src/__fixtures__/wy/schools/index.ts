// Every fixture of Wyoming's school and education family, in file-name order (PIPE-rules-fixtures
// rule 1), and the family's rule declarations (PIPE-rules-fixtures rule 5).
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as superintendent2022 } from './2022-superintendent.fixtures.ts';
import { fixture as trustees2022 } from './2022-trustees.fixtures.ts';
import { fixture as trustees2024 } from './2024-trustees.fixtures.ts';
import { fixture as superintendent2026 } from './2026-superintendent.fixtures.ts';
import { fixture as trustees2026 } from './2026-trustees.fixtures.ts';
import { fixture as superintendent2030 } from './2030-superintendent-statute.fixtures.ts';

export const WY_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  superintendent2022,
  trustees2022,
  trustees2024,
  superintendent2026,
  trustees2026,
  superintendent2030,
];

/**
 * The cases whose published date moved over a Wyoming holiday the federal list lacks: none. No
 * published date of this family moved at all.
 */
export const WY_SCHOOLS_STATE_TEST_CASES: readonly string[] = [];

const SUPERINTENDENT_AWAITED =
  "The Secretary of State's 2030 election calendar once published; the 2018 calendar is not on the Secretary of State's host (its address answers 404)";
const SPARSE_REASON =
  'The office is elected every fourth year; the 2022 and 2026 calendars are the published years in reach, and the 2030 statute cases make the third contest year';

/** One declaration per (track set, track) pair the fixtures exercise. */
export const WY_SCHOOLS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'wy.wy_school_nonpartisan.nonpartisan',
    trackSet: 'wy_school_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The general is the Tuesday after the first Monday in November (November 2 to 8), so the application opens ninety days before it on a Wednesday, August 4 to 10, and closes seventy-one days before it on a Monday, August 23 to 29; W.S. 8-4-101 and the federal list name no holiday on those days (Labor Day is the first Monday in September).',
    },
  },
  {
    id: 'wy.wy_school_partisan.party_primary',
    trackSet: 'wy_school_partisan',
    track: 'party_primary',
    rolled: {
      sparse: true,
      publishedYears: [2022, 2026],
      awaited: SUPERINTENDENT_AWAITED,
      reason: SPARSE_REASON,
      roll: {
        never: true,
        fields: ['opensOn', 'closesOn'],
        reason:
          'The application opens on a Thursday, May 12 to 18, and closes on a Friday, May 27 to June 2 (96 and 81 days before the primary of August 16 to 22); W.S. 8-4-101 names no holiday on those days (Memorial Day is a Monday).',
      },
    },
  },
  {
    id: 'wy.wy_school_partisan.independent',
    trackSet: 'wy_school_partisan',
    track: 'independent',
    rolled: {
      sparse: true,
      publishedYears: [2022, 2026],
      awaited: SUPERINTENDENT_AWAITED,
      reason: SPARSE_REASON,
      roll: {
        never: true,
        fields: ['closesOn'],
        reason:
          'The petition is due seventy-one days before the general of November 2 to 8: a Monday, August 23 to 29. W.S. 8-4-101 names no holiday then; Labor Day is the first Monday in September.',
      },
    },
  },
];
