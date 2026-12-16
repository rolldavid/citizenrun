// Every fixture of Oregon's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as courts2021 } from './2021-courts.fixtures.ts';
import { fixture as courts2022 } from './2022-courts.fixtures.ts';
import { fixture as courts2023 } from './2023-courts.fixtures.ts';
import { fixture as courts2024 } from './2024-courts.fixtures.ts';
import { fixture as courts2025 } from './2025-courts.fixtures.ts';
import { fixture as courts2026 } from './2026-courts.fixtures.ts';

export const OR_COURTS_FIXTURES: readonly RulesFixture[] = [
  courts2021,
  courts2022,
  courts2023,
  courts2024,
  courts2025,
  courts2026,
];
