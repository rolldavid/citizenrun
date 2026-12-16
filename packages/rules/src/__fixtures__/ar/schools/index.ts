// Every fixture of Arkansas's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as school2024 } from './2024-school.fixtures.ts';
import { fixture as school2026 } from './2026-school.fixtures.ts';

export const AR_SCHOOLS_FIXTURES: readonly RulesFixture[] = [school2024, school2026];
