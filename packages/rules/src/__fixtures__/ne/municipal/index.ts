// Every fixture of Nebraska's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as statewide2022 } from './2022-statewide.fixtures.ts';
import { fixture as statewide2024 } from './2024-statewide.fixtures.ts';
import { fixture as statewide2026 } from './2026-statewide.fixtures.ts';

export const NE_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  statewide2022,
  statewide2024,
  statewide2026,
];
