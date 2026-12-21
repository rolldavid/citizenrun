// Every fixture of New Hampshire's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as calendar2022 } from './2022-calendar.fixtures.ts';
import { fixture as calendar2024 } from './2024-calendar.fixtures.ts';
import { fixture as calendar2026 } from './2026-calendar.fixtures.ts';

export const NH_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  calendar2022,
  calendar2024,
  calendar2026,
];

/** No case's published date moved over a New Hampshire holiday the federal list lacks. */
export const NH_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
