// Every fixture of Kansas's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as local2021 } from './2021-local.fixtures.ts';
import { fixture as primary2022 } from './2022-primary.fixtures.ts';
import { fixture as local2023 } from './2023-local.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as local2025 } from './2025-local.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';

export const KS_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  local2021,
  primary2022,
  local2023,
  primary2024,
  local2025,
  primary2026,
];
