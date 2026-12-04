// Every fixture of Nebraska's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as primary2022 } from './2022-primary-school.fixtures.ts';
import { fixture as primary2024 } from './2024-primary-school.fixtures.ts';
import { fixture as primary2026 } from './2026-primary-school.fixtures.ts';

export const NE_SCHOOLS_FIXTURES: readonly RulesFixture[] = [primary2022, primary2024, primary2026];
