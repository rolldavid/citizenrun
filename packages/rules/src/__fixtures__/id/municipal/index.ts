// Every fixture of Idaho's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2019 } from './2019-general.fixtures.ts';
import { fixture as general2021 } from './2021-general.fixtures.ts';
import { fixture as general2023 } from './2023-general.fixtures.ts';
import { fixture as general2025 } from './2025-general.fixtures.ts';
import { fixture as general2027 } from './2027-general.fixtures.ts';

/** The fixtures the suite runs: their roll walks start in 2023, inside the federal list's years. */
export const ID_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  general2023,
  general2025,
  general2027,
];

/**
 * The 2019 and 2021 calendars: a roll walk from them reads the holiday lists of 2018 and 2020,
 * before the federal list's first year, so the family test checks them against the calendar only.
 */
export const ID_MUNICIPAL_EARLIER_FIXTURES: readonly RulesFixture[] = [general2019, general2021];
