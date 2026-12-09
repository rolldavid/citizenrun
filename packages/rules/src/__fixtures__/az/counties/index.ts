// Every fixture of Arizona's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as calendar2022 } from './2022-calendar.fixtures.ts';
import { fixture as calendar2024 } from './2024-calendar.fixtures.ts';
import { fixture as calendar2026 } from './2026-calendar.fixtures.ts';

export const AZ_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  calendar2022,
  calendar2024,
  calendar2026,
];

/**
 * Cases the family test leaves to the state test, which runs them with Arizona's holidays: none.
 * No fixture date moved over a holiday the federal list lacks.
 */
export const AZ_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
