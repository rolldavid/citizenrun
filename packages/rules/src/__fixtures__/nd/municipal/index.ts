// Every fixture of North Dakota's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as city2022 } from './2022-city.fixtures.ts';
import { fixture as city2024 } from './2024-city.fixtures.ts';
import { fixture as city2026 } from './2026-city.fixtures.ts';

export const ND_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [city2022, city2024, city2026];

/**
 * The cases whose published date moved over a North Dakota holiday the federal list lacks: none.
 * Each year's first filing day moved off New Year's Day or a weekend, which both lists hold.
 */
export const ND_MUNICIPAL_STATE_TEST_CASES: readonly string[] = [];
