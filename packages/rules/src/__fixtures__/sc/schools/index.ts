// Every fixture of South Carolina's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2018 } from './2018-general-school.fixtures.ts';
import { fixture as general2022 } from './2022-general-school.fixtures.ts';
import { fixture as general2024 } from './2024-general-school.fixtures.ts';
import { fixture as general2026 } from './2026-general-school.fixtures.ts';

export const SC_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  general2018,
  general2022,
  general2024,
  general2026,
];
