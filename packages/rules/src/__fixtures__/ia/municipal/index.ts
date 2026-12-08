// Every fixture of Iowa's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as citySchool2021 } from './2021-city-school.fixtures.ts';
import { fixture as citySchool2023 } from './2023-city-school.fixtures.ts';
import { fixture as citySchool2025 } from './2025-city-school.fixtures.ts';
import { fixture as citySchool2027 } from './2027-city-school.fixtures.ts';

/** The fixtures the family suite runs: their roll walks start in 2023, inside the federal list's years. */
export const IA_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  citySchool2023,
  citySchool2025,
  citySchool2027,
];

/**
 * The 2021 calendar: a roll walk from it reads the holiday list of 2020, before the federal list's
 * first year, so the family test checks it against the calendar only; the state test runs it with
 * the state's holidays.
 */
export const IA_MUNICIPAL_EARLIER_FIXTURES: readonly RulesFixture[] = [citySchool2021];
