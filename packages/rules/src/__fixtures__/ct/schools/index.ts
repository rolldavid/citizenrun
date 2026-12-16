// Every fixture of Connecticut's school and education family, in file-name order
// (PIPE-rules-fixtures rule 1): the Secretary of the State's 2021, 2023 and 2025 municipal election
// calendars, and its 2024 and 2026 state election calendars, years with no municipal election.
import type { RulesFixture } from '../../../types.ts';
import { fixture as municipal2021 } from './2021-municipal.fixtures.ts';
import { fixture as municipal2023 } from './2023-municipal.fixtures.ts';
import { fixture as state2024 } from './2024-state.fixtures.ts';
import { fixture as municipal2025 } from './2025-municipal.fixtures.ts';
import { fixture as state2026 } from './2026-state.fixtures.ts';

export const CT_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  municipal2021,
  municipal2023,
  state2024,
  municipal2025,
  state2026,
];

/** No case's published date moved over a Connecticut holiday the federal list lacks. */
export const CT_SCHOOLS_STATE_TEST_CASES: readonly string[] = [];

export { CT_SCHOOLS_DECLARED_RULES } from './declarations.ts';
