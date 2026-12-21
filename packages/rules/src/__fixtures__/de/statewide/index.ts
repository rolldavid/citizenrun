// Every fixture of Delaware's statewide family, in file-name order (PIPE-rules-fixtures rule 1):
// the Department of Elections' 2022, 2024 and 2026 election calendars.
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as primary2022 } from './2022-primary.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';

export const DE_STATEWIDE_FIXTURES: readonly RulesFixture[] = [
  general2022,
  primary2022,
  general2024,
  primary2024,
  general2026,
  primary2026,
];

/**
 * No case's published date moved over a Delaware holiday the federal list lacks: the 2024
 * unaffiliated declaration moved over a Sunday and Labor Day, the 2026 write-in declaration over a
 * Sunday.
 */
export const DE_STATEWIDE_STATE_TEST_CASES: readonly string[] = [];

export { DE_STATEWIDE_DECLARED_RULES } from './declarations.ts';
