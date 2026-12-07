// Every fixture of New York's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as annual2021Wynantskill } from './2021-annual-wynantskill.fixtures.ts';
import { fixture as annual2023Wynantskill } from './2023-annual-wynantskill.fixtures.ts';
import { fixture as annual2024Hudson } from './2024-annual-hudson.fixtures.ts';
import { fixture as annual2024Wynantskill } from './2024-annual-wynantskill.fixtures.ts';
import { fixture as annual2025Hudson } from './2025-annual-hudson.fixtures.ts';
import { fixture as annual2025Wynantskill } from './2025-annual-wynantskill.fixtures.ts';
import { fixture as annual2026Hudson } from './2026-annual-hudson.fixtures.ts';
import { fixture as annual2026Wynantskill } from './2026-annual-wynantskill.fixtures.ts';

export const NY_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  annual2021Wynantskill,
  annual2023Wynantskill,
  annual2024Hudson,
  annual2024Wynantskill,
  annual2025Hudson,
  annual2025Wynantskill,
  annual2026Hudson,
  annual2026Wynantskill,
];
