// Every fixture of Oregon's special-district family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as districtMay2023 } from './2023-district-may.fixtures.ts';
import { fixture as districtMay2025 } from './2025-district-may.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as districtMay2027 } from './2027-district-may.fixtures.ts';

/** The fixtures the family test runs on the federal holiday list; no date of them is rolled. */
export const OR_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  districtMay2023,
  districtMay2025,
  general2026,
  districtMay2027,
];
