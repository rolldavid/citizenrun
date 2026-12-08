// Every fixture of New Mexico's municipal family, in file-name order (PIPE-rules-fixtures rule 1). The
// 2020 fixture predates the federal holiday list the family test runs on.
import type { RulesFixture } from '../../../types.ts';
import { fixture as officer2020 } from './2020-officer.fixtures.ts';
import { fixture as local2021 } from './2021-local.fixtures.ts';
import { fixture as officer2022 } from './2022-officer.fixtures.ts';
import { fixture as local2023 } from './2023-local.fixtures.ts';
import { fixture as officer2024 } from './2024-officer.fixtures.ts';
import { fixture as local2025 } from './2025-local.fixtures.ts';
import { fixture as officer2026 } from './2026-officer.fixtures.ts';

export const NM_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  local2021,
  officer2022,
  local2023,
  officer2024,
  local2025,
  officer2026,
];

/** Fixtures before the first year of the federal holiday list: the state test runs them with New
 * Mexico's holidays. */
export const NM_MUNICIPAL_STATE_TEST_FIXTURES: readonly RulesFixture[] = [officer2020];
