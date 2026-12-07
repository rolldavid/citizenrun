// Every fixture of Pennsylvania's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as municipal2021 } from './2021-municipal.fixtures.ts';
import { fixture as municipal2023 } from './2023-municipal.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as municipal2025 } from './2025-municipal.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';

export const PA_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  municipal2021,
  municipal2023,
  general2024,
  municipal2025,
  general2026,
];
