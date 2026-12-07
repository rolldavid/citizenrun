// Every fixture of Colorado's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as primary2022 } from './2022-primary.fixtures.ts';
import { fixture as writeIn2022 } from './2022-write-in.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';

export const CO_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  general2022,
  primary2022,
  writeIn2022,
  general2024,
  primary2024,
  general2026,
  primary2026,
];

/**
 * Cases the family test leaves to the state test: none. No published date of this family moved
 * over a Colorado holiday that the federal list lacks.
 */
export const CO_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
