// Every fixture of Oklahoma's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as municipal2021 } from './2021-municipal.fixtures.ts';
import { fixture as municipal2023 } from './2023-municipal.fixtures.ts';
import { fixture as municipal2025 } from './2025-municipal.fixtures.ts';
import { fixture as municipal2027 } from './2027-municipal.fixtures.ts';

/** The fixtures the family suite runs: their roll walks start in 2023, inside the federal list's years. */
export const OK_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  municipal2023,
  municipal2025,
  municipal2027,
];

/**
 * The 2021 packet: a roll walk from it reads the holiday list of 2020, before the federal list's
 * first year, so the family test checks it against the packet only; the state test runs it with
 * the state's holidays.
 */
export const OK_MUNICIPAL_EARLIER_FIXTURES: readonly RulesFixture[] = [municipal2021];
