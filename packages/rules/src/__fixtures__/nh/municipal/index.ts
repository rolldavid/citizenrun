// Every fixture of New Hampshire's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as town2024 } from './2024-town.fixtures.ts';
import { fixture as manchester } from './2025-manchester-municipal.fixtures.ts';
import { fixture as town2025 } from './2025-town.fixtures.ts';
import { fixture as town2026 } from './2026-town.fixtures.ts';

export const NH_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  town2024,
  manchester,
  town2025,
  town2026,
];
