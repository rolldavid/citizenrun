// Every fixture of Iowa's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as jasper2021 } from './2021-regular-jasper.fixtures.ts';
import { fixture as school2023 } from './2023-school-calendar.fixtures.ts';
import { fixture as state2025 } from './2025-state-calendar.fixtures.ts';

export const IA_SCHOOLS_FIXTURES: readonly RulesFixture[] = [jasper2021, school2023, state2025];

/**
 * Cases the family test leaves to the state test, which runs them with Iowa's holidays: the 2021
 * case, whose year the federal holiday list (from 2021) cannot reach back from. No published date
 * moved.
 */
export const IA_SCHOOLS_STATE_TEST_CASES: readonly string[] = ['ia-2021-school-board-jasper'];
