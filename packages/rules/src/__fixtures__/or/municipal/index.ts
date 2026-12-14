// Every fixture of Oregon's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2020 } from './2020-general.fixtures.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';

/** The fixtures the suite runs: their roll walks start in 2022, inside the federal list's years. */
export const OR_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  general2022,
  general2024,
  general2026,
];

/**
 * The 2020 calendar: a roll walk from it reads the 2019 and 2020 holiday lists, before the federal
 * list's first year, so the family test checks it against the calendar only.
 */
export const OR_MUNICIPAL_EARLIER_FIXTURES: readonly RulesFixture[] = [general2020];
