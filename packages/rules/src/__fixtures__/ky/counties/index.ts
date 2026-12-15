// Every fixture of Kentucky's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as county2022 } from './2022-county.fixtures.ts';
import { fixture as county2024 } from './2024-county.fixtures.ts';
import { fixture as county2026 } from './2026-county.fixtures.ts';

export const KY_COUNTIES_FIXTURES: readonly RulesFixture[] = [county2022, county2024, county2026];

/**
 * The cases whose published date moved over a Kentucky holiday the federal list lacks: none. No
 * published date of these fixtures moved.
 */
export const KY_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
