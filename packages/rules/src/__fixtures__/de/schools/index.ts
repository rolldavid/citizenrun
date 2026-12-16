// Every fixture of Delaware's schools family, in file-name order (PIPE-rules-fixtures rule 1): the
// school board elections of 2022 to 2026 as the Department of Elections' election calendars of those
// years publish them.
import type { RulesFixture } from '../../../types.ts';
import { fixture as school2022 } from './2022-school.fixtures.ts';
import { fixture as school2023 } from './2023-school.fixtures.ts';
import { fixture as school2024 } from './2024-school.fixtures.ts';
import { fixture as school2025 } from './2025-school.fixtures.ts';
import { fixture as school2026 } from './2026-school.fixtures.ts';

export const DE_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  school2022,
  school2023,
  school2024,
  school2025,
  school2026,
];

/** No case's published date moved over a Delaware holiday the federal list lacks. */
export const DE_SCHOOLS_STATE_TEST_CASES: readonly string[] = [];

export { DE_SCHOOLS_DECLARED_RULES } from './declarations.ts';
