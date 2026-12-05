// Every fixture of Nebraska's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as primary2022 } from './2022-primary-school.fixtures.ts';
import { fixture as primary2024 } from './2024-primary-school.fixtures.ts';
import { fixture as primary2026 } from './2026-primary-school.fixtures.ts';

export const NE_SCHOOLS_FIXTURES: readonly RulesFixture[] = [primary2022, primary2024, primary2026];

/**
 * The cases whose published date moved over a Nebraska holiday the federal list lacks (Arbor Day,
 * 29 April 2022): the family test leaves them out, and the state test runs them with the state's
 * holidays.
 */
export const NE_SCHOOLS_STATE_TEST_CASES: readonly string[] = [
  'ne-2022-primary-schoolBoard-write-in',
  'ne-2022-primary-stateBoard-write-in',
];
