// Every fixture of Arkansas's statewide family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as handbook2022 } from './2022-handbook.fixtures.ts';
import { fixture as handbook2024 } from './2024-handbook.fixtures.ts';
import { fixture as handbook2026 } from './2026-handbook.fixtures.ts';

export const AR_STATEWIDE_FIXTURES: readonly RulesFixture[] = [
  handbook2022,
  handbook2024,
  handbook2026,
];
