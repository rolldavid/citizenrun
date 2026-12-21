// Every fixture of Delaware's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as calendar2022 } from './2022-calendar.fixtures.ts';
import { fixture as calendar2024 } from './2024-calendar.fixtures.ts';
import { fixture as calendar2026 } from './2026-calendar.fixtures.ts';

export const DE_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  calendar2022,
  calendar2024,
  calendar2026,
];

/**
 * No case's published date moved over a Delaware holiday the federal list lacks: the two moves the
 * calendars publish (2024's September 1 and 2026's September 20) are over a Sunday, and 2024's over
 * Labor Day.
 */
export const DE_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
