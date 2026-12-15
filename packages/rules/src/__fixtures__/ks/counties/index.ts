// Every fixture of Kansas's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as primary2022 } from './2022-primary.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';

export const KS_COUNTIES_FIXTURES: readonly RulesFixture[] = [primary2022, primary2024, primary2026];

/**
 * The cases whose published date moved over a Kansas holiday the federal list lacks: none. The only
 * moved date is June 1, 2024, a Saturday, which both lists treat alike.
 */
export const KS_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
