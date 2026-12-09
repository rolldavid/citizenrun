// Every fixture of South Carolina's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2022 } from './2022-general-election.fixtures.ts';
import { fixture as general2024 } from './2024-general-election.fixtures.ts';
import { fixture as general2026 } from './2026-general-election.fixtures.ts';

export const SC_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  general2022,
  general2024,
  general2026,
];

/**
 * The cases whose published date moved over a South Carolina holiday the federal list lacks: none.
 * The one published move, the 2024 close, moved over a weekend (D-951).
 */
export const SC_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
