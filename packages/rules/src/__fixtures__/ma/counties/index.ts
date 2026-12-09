// Every fixture of Massachusetts's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as election2022 } from './2022-state-election.fixtures.ts';
import { fixture as primary2022 } from './2022-state-primary.fixtures.ts';
import { fixture as election2024 } from './2024-state-election.fixtures.ts';
import { fixture as primary2024 } from './2024-state-primary.fixtures.ts';
import { fixture as election2026 } from './2026-state-election.fixtures.ts';
import { fixture as primary2026 } from './2026-state-primary.fixtures.ts';

export const MA_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  election2022,
  primary2022,
  election2024,
  primary2024,
  election2026,
  primary2026,
];

/** No case's published date moved over a Massachusetts holiday the federal list lacks. */
export const MA_COUNTIES_STATE_TEST_CASES: readonly string[] = [];

export { MA_COUNTIES_DECLARED_RULES } from './declarations.ts';
