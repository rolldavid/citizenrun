// Every fixture of Ohio's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as cuyahogaGeneral2024 } from './2024-general-cuyahoga-council.fixtures.ts';
import { fixture as cuyahogaPrimary2024 } from './2024-primary-cuyahoga-council.fixtures.ts';
import { fixture as cuyahogaGeneral2026 } from './2026-general-cuyahoga-council.fixtures.ts';
import { fixture as cuyahogaPrimary2026 } from './2026-primary-cuyahoga-council.fixtures.ts';

export const OH_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  cuyahogaGeneral2024,
  cuyahogaPrimary2024,
  cuyahogaGeneral2026,
  cuyahogaPrimary2026,
];
