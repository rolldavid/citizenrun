// Every fixture of Nebraska's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as primary2022 } from './2022-primary.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';

export const NE_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  general2022,
  primary2022,
  general2024,
  primary2024,
  general2026,
  primary2026,
];

/**
 * The cases whose published date moved over a Nebraska holiday the federal list lacks: the family
 * test leaves them out, and the state test runs them with the state's holidays (README "Rules
 * parts" item 4).
 */
export const NE_COUNTIES_STATE_TEST_CASES: readonly string[] = ['ne-2022-primary-write-in'];
