// Every fixture of Maryland's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as calendar2018 } from './2018-gubernatorial.fixtures.ts';
import { fixture as calendar2022 } from './2022-gubernatorial.fixtures.ts';
import { fixture as calendar2024 } from './2024-presidential.fixtures.ts';
import { fixture as calendar2026 } from './2026-gubernatorial.fixtures.ts';

export const MD_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  calendar2018,
  calendar2022,
  calendar2024,
  calendar2026,
];

/**
 * The cases whose published date moved over a Maryland holiday the federal list lacks: none. The one
 * moved date, the 2024 withdrawal deadline, moved off Presidents' Day, which the federal list holds
 * (README "Rules parts" item 4).
 */
export const MD_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
