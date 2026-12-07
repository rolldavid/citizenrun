// Every fixture of New Mexico's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2020 } from './2020-general.fixtures.ts';
import { fixture as primary2020 } from './2020-primary.fixtures.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as guide2026 } from './2026-guide.fixtures.ts';
import { fixture as proclamation2026 } from './2026-proclamation.fixtures.ts';

export const NM_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  general2020,
  primary2020,
  general2022,
  general2024,
  primary2024,
  guide2026,
  proclamation2026,
];

/**
 * Cases the family test leaves to the state test: none. No published date of this family moved
 * over a New Mexico holiday that the federal list lacks.
 */
export const NM_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
