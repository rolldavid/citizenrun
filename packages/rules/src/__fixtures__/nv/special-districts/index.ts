// Every fixture of Nevada's special-district family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as cycle2022 } from './2022-cycle.fixtures.ts';
import { fixture as cycle2024 } from './2024-cycle.fixtures.ts';
import { fixture as cycle2026 } from './2026-cycle.fixtures.ts';

/** The fixtures the family test runs on the federal holiday list; no date of them is rolled. */
export const NV_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  cycle2022,
  cycle2024,
  cycle2026,
];
