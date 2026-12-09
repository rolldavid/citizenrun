// Every fixture of New Jersey's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as annual2024 } from './2024-annual.fixtures.ts';
import { fixture as annual2025 } from './2025-annual.fixtures.ts';
import { fixture as annual2026 } from './2026-annual.fixtures.ts';
import { fixture as annual2027 } from './2027-annual.fixtures.ts';

export const NJ_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  annual2024,
  annual2025,
  annual2026,
  annual2027,
];
