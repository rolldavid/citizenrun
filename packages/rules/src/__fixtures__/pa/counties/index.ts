// Every fixture of Pennsylvania's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as municipal2021 } from './2021-municipal.fixtures.ts';
import { fixture as municipal2023 } from './2023-municipal.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as municipal2025 } from './2025-municipal.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';

export const PA_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  municipal2021,
  municipal2023,
  general2024,
  municipal2025,
  general2026,
];

/**
 * The cases whose published date moved over a Pennsylvania holiday the federal list lacks: none,
 * since the only moved date (August 2, 2021) moved off a Sunday (README "Rules parts" item 4).
 */
export const PA_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
