// Every fixture of Maryland's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as gubernatorial2022 } from './2022-gubernatorial-school.fixtures.ts';
import { fixture as presidential2024 } from './2024-presidential-school.fixtures.ts';
import { fixture as gubernatorial2026 } from './2026-gubernatorial-school.fixtures.ts';

export const MD_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  gubernatorial2022,
  presidential2024,
  gubernatorial2026,
];
