// Every fixture of New Mexico's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as courts2020Officer } from './2020-officer.fixtures.ts';
import { fixture as courts2020Primary } from './2020-primary.fixtures.ts';
import { fixture as courts2021Local } from './2021-local.fixtures.ts';
import { fixture as courts2022General } from './2022-general.fixtures.ts';
import { fixture as courts2022Officer } from './2022-officer.fixtures.ts';
import { fixture as courts2023Local } from './2023-local.fixtures.ts';
import { fixture as courts2024General } from './2024-general.fixtures.ts';
import { fixture as courts2024Officer } from './2024-officer.fixtures.ts';
import { fixture as courts2025Local } from './2025-local.fixtures.ts';
import { fixture as courts2026General } from './2026-general.fixtures.ts';
import { fixture as courts2026Officer } from './2026-officer.fixtures.ts';
import { fixture as courts2026Retention } from './2026-retention.fixtures.ts';

export const NM_COURTS_FIXTURES: readonly RulesFixture[] = [
  courts2020Officer,
  courts2020Primary,
  courts2021Local,
  courts2022General,
  courts2022Officer,
  courts2023Local,
  courts2024General,
  courts2024Officer,
  courts2025Local,
  courts2026General,
  courts2026Officer,
  courts2026Retention,
];
