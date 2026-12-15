// Every fixture of Kentucky's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as judicial2022 } from './2022-judicial.fixtures.ts';
import { fixture as judicial2024 } from './2024-judicial.fixtures.ts';
import { fixture as judicial2026 } from './2026-judicial.fixtures.ts';

export const KY_COURTS_FIXTURES: readonly RulesFixture[] = [
  judicial2022,
  judicial2024,
  judicial2026,
];
