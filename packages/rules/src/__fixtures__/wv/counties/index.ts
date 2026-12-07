// Every fixture of West Virginia's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as guide2018 } from './2018-running-for-office.fixtures.ts';
import { fixture as guide2022 } from './2022-running-for-office.fixtures.ts';
import { fixture as guide2024 } from './2024-running-for-office.fixtures.ts';
import { fixture as calendar2026 } from './2026-elections-calendar.fixtures.ts';

export { WV_COUNTIES_STATUTE_CASES } from './statute-cases.ts';

export const WV_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  guide2018,
  guide2022,
  guide2024,
  calendar2026,
];

/**
 * The cases whose published date moved over a West Virginia holiday the federal list lacks: none.
 * The one moved date, the nomination certificate of 2026, moved off a Saturday (README "Rules
 * parts" item 4).
 */
export const WV_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
