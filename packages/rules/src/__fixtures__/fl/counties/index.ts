// Every fixture of Florida's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as calendar2022 } from './2022-calendar.fixtures.ts';
import { fixture as miamiDade2022 } from './2022-miami-dade.fixtures.ts';
import { fixture as calendar2024 } from './2024-calendar.fixtures.ts';
import { fixture as miamiDadeMayor2024 } from './2024-miami-dade-mayor.fixtures.ts';
import { fixture as electionDates2026 } from './2026-election-dates.fixtures.ts';
import { fixture as miamiDadeCommissioners2026 } from './2026-miami-dade-commissioners.fixtures.ts';
import { fixture as qualifying2026 } from './2026-qualifying.fixtures.ts';

export const FL_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  calendar2022,
  miamiDade2022,
  calendar2024,
  miamiDadeMayor2024,
  electionDates2026,
  miamiDadeCommissioners2026,
  qualifying2026,
];

/**
 * The cases whose published date moved over a Florida holiday the federal list lacks: none. No
 * published date moved: the Division of Elections' calendars say a deadline that falls on a weekend
 * or a legal holiday does not move unless a law or rule says so, and the 2024 county period closed
 * at noon on Friday June 14, 2024 (D-951).
 */
export const FL_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
