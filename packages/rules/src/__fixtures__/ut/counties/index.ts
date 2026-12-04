// Every fixture of Utah's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as regular2022 } from './2022-regular.fixtures.ts';
import { fixture as regular2024 } from './2024-regular.fixtures.ts';
import { fixture as regular2026 } from './2026-regular.fixtures.ts';

export const UT_COUNTIES_FIXTURES: readonly RulesFixture[] = [regular2022, regular2024, regular2026];

/**
 * The cases whose published date moved over a Utah holiday the federal list lacks: none. Every
 * date these fixtures publish is computed the same on the federal list (README "Rules parts" item 4).
 */
export const UT_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
