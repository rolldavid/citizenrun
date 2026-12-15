// Every fixture of Alabama's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as statewide2022 } from './2022-statewide.fixtures.ts';
import { fixture as statewide2024 } from './2024-statewide.fixtures.ts';
import { fixture as statewide2026 } from './2026-statewide.fixtures.ts';

export const AL_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  statewide2022,
  statewide2024,
  statewide2026,
];

/**
 * The cases whose published date moved over an Alabama holiday the federal list lacks: none, since
 * no date of these calendars moved (README "Rules parts" item 4).
 */
export const AL_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
