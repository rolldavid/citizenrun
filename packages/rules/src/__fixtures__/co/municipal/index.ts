// Every fixture of Colorado's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as wellington2022 } from './2022-wellington.fixtures.ts';
import { fixture as wellington2024 } from './2024-wellington.fixtures.ts';
import { fixture as lyons2026 } from './2026-lyons.fixtures.ts';

export const CO_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  wellington2022,
  wellington2024,
  lyons2026,
];
