// Every fixture of New Mexico's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as local2021 } from './2021-local.fixtures.ts';
import { fixture as local2023 } from './2023-local.fixtures.ts';
import { fixture as local2025 } from './2025-local.fixtures.ts';

export const NM_SCHOOLS_FIXTURES: readonly RulesFixture[] = [local2021, local2023, local2025];
