// Every fixture of Mississippi's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2022 } from './2022-general-school.fixtures.ts';
import { fixture as general2024 } from './2024-general-school.fixtures.ts';
import { fixture as general2025 } from './2025-general-school.fixtures.ts';
import { fixture as general2026 } from './2026-general-school.fixtures.ts';

export const MS_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  general2022,
  general2024,
  general2025,
  general2026,
];
