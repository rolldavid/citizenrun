// Every fixture of Arizona's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as courts2022 } from './2022-courts.fixtures.ts';
import { fixture as courts2024 } from './2024-courts.fixtures.ts';
import { fixture as writeIn2024 } from './2024-write-in.fixtures.ts';
import { fixture as courts2026 } from './2026-courts.fixtures.ts';

export const AZ_COURTS_FIXTURES: readonly RulesFixture[] = [
  courts2022,
  courts2024,
  writeIn2024,
  courts2026,
];
