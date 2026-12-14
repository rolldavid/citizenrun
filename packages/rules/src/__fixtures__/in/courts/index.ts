// Every fixture of Indiana's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as courts2022 } from './2022-courts.fixtures.ts';
import { fixture as retention2022 } from './2022-retention.fixtures.ts';
import { fixture as courts2024 } from './2024-courts.fixtures.ts';
import { fixture as retention2024 } from './2024-retention.fixtures.ts';
import { fixture as courts2026 } from './2026-courts.fixtures.ts';
import { fixture as retention2026 } from './2026-retention.fixtures.ts';

export const IN_COURTS_FIXTURES: readonly RulesFixture[] = [
  courts2022,
  retention2022,
  courts2024,
  retention2024,
  courts2026,
  retention2026,
];
