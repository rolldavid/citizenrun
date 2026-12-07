// Every fixture of New Mexico's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as courts2020Primary } from './2020-primary.fixtures.ts';
import { fixture as courts2022General } from './2022-general.fixtures.ts';
import { fixture as courts2024General } from './2024-general.fixtures.ts';
import { fixture as courts2026General } from './2026-general.fixtures.ts';
import { fixture as courts2026Retention } from './2026-retention.fixtures.ts';

export const NM_COURTS_FIXTURES: readonly RulesFixture[] = [
  courts2020Primary,
  courts2022General,
  courts2024General,
  courts2026General,
  courts2026Retention,
];
