// Every fixture of Kentucky's special-district family, in file-name order (PIPE-rules-fixtures
// rule 1): the State Board of Elections' published calendars of 2022, 2024 and 2026.
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';

/** The fixtures the family test runs on the federal holiday list. */
export const KY_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  general2022,
  general2024,
  general2026,
];

/**
 * The cases whose published date moved over a Kentucky holiday the federal list lacks: none
 * (README "Rules parts" item 4). The state test declares the June deadline's rule against
 * Kentucky's own list (the family record's "Cases for the state test").
 */
export const KY_SPECIAL_DISTRICTS_STATE_TEST_CASES: readonly string[] = [];
