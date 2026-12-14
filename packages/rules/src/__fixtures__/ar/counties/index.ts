// Every fixture of Arkansas's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as county2022 } from './2022-county.fixtures.ts';
import { fixture as county2024 } from './2024-county.fixtures.ts';
import { fixture as county2026 } from './2026-county.fixtures.ts';

export const AR_COUNTIES_FIXTURES: readonly RulesFixture[] = [county2022, county2024, county2026];

/**
 * The cases whose published date moved over an Arkansas holiday the federal list lacks: none. The
 * one date that moved, the 2026 party filing deadline, moved over Veterans Day, which the federal
 * list holds (D-951).
 */
export const AR_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
