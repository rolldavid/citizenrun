// Every fixture of Tennessee's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as august2022 } from './2022-august.fixtures.ts';
import { fixture as august2024 } from './2024-august.fixtures.ts';
import { fixture as august2026Shelby } from './2026-august-shelby.fixtures.ts';
import { fixture as august2026 } from './2026-august.fixtures.ts';

export const TN_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  august2022,
  august2024,
  august2026Shelby,
  august2026,
];
