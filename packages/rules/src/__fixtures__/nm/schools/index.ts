// Every fixture of New Mexico's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as local2021 } from './2021-local.fixtures.ts';
import { fixture as primaryGuide2022 } from './2022-primary-guide.fixtures.ts';
import { fixture as local2023 } from './2023-local.fixtures.ts';
import { fixture as primaryGuide2024 } from './2024-primary-guide.fixtures.ts';
import { fixture as local2025 } from './2025-local.fixtures.ts';
import { fixture as primaryGuide2026 } from './2026-primary-guide.fixtures.ts';

export const NM_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  local2021,
  primaryGuide2022,
  local2023,
  primaryGuide2024,
  local2025,
  primaryGuide2026,
];
