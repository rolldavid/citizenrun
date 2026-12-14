// Every fixture of Arkansas's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as handbook2022 } from './2022-handbook.fixtures.ts';
import { fixture as handbook2024 } from './2024-handbook.fixtures.ts';
import { fixture as handbook2026 } from './2026-handbook.fixtures.ts';

export const AR_COURTS_FIXTURES: readonly RulesFixture[] = [
  handbook2022,
  handbook2024,
  handbook2026,
];

/**
 * The cases whose published date moved over an Arkansas holiday the federal list lacks: none. The
 * one date that moved, the 2026 fee period's last day, moved over Veterans Day, which the federal
 * list holds (D-951).
 */
export const AR_COURTS_STATE_TEST_CASES: readonly string[] = [];
