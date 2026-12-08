// Every fixture of New York's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as courts2023 } from './2023-political-calendar.fixtures.ts';
import { fixture as courts2024 } from './2024-political-calendar.fixtures.ts';
import { fixture as courts2025 } from './2025-political-calendar.fixtures.ts';
import { fixture as courts2026 } from './2026-political-calendar.fixtures.ts';

export const NY_COURTS_FIXTURES: readonly RulesFixture[] = [
  courts2023,
  courts2024,
  courts2025,
  courts2026,
];
