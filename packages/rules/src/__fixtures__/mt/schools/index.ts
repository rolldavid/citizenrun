// Every fixture of Montana's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as school2024 } from './2024-school.fixtures.ts';
import { fixture as school2025 } from './2025-school.fixtures.ts';
import { fixture as countyGeneral2026 } from './2026-county-general.fixtures.ts';
import { fixture as county2026 } from './2026-county.fixtures.ts';
import { fixture as school2026 } from './2026-school.fixtures.ts';
import { fixture as school2027 } from './2027-school.fixtures.ts';

export const MT_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  school2024,
  school2025,
  countyGeneral2026,
  county2026,
  school2026,
  school2027,
];
