// Every fixture of Utah's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as stateBoard2022 } from './2022-regular-state-board.fixtures.ts';
import { fixture as stateBoard2024 } from './2024-regular-state-board.fixtures.ts';
import { fixture as stateBoard2026 } from './2026-regular-state-board.fixtures.ts';

export const UT_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  stateBoard2022,
  stateBoard2024,
  stateBoard2026,
];
