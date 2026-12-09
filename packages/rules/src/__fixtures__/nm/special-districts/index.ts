// Every fixture of New Mexico's special-district family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as local2021 } from './2021-local.fixtures.ts';
import { fixture as bernalillo2023 } from './2023-bernalillo-proclamation.fixtures.ts';
import { fixture as local2023 } from './2023-local.fixtures.ts';
import { fixture as local2025 } from './2025-local.fixtures.ts';

/** The fixtures the family test runs on the federal holiday list; no date of them moved. */
export const NM_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  local2021,
  bernalillo2023,
  local2023,
  local2025,
];
