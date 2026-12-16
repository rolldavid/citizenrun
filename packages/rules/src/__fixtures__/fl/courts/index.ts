// Every fixture of Florida's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as calendar2022 } from './2022-calendar.fixtures.ts';
import { fixture as calendar2024 } from './2024-calendar.fixtures.ts';
import { fixture as calendar2026 } from './2026-calendar.fixtures.ts';

export const FL_COURTS_FIXTURES: readonly RulesFixture[] = [
  calendar2022,
  calendar2024,
  calendar2026,
];

/**
 * The cases whose published date moved over a Florida holiday the federal list lacks: none. No
 * judicial date moved: the 2024 period closed at noon on Friday, April 26, 2024, the day s.
 * 683.01(1)(k), F.S., names Confederate Memorial Day, unmoved.
 */
export const FL_COURTS_STATE_TEST_CASES: readonly string[] = [];
