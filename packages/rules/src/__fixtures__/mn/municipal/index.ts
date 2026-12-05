// Every fixture of Minnesota's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as townsMarch2022 } from './2022-towns-march.fixtures.ts';
import { fixture as calendar2024 } from './2024-calendar.fixtures.ts';
import { fixture as combined2025 } from './2025-combined.fixtures.ts';
import { fixture as calendar2026 } from './2026-calendar.fixtures.ts';

export const MN_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  townsMarch2022,
  calendar2024,
  combined2025,
  calendar2026,
];
