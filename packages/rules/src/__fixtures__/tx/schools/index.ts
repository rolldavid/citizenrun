// Every fixture of Texas's school and education family, in file-name order (PIPE-rules-fixtures
// rule 1). No case moved over a Texas holiday, so none is left for the state test.
import type { RulesFixture } from '../../../types.ts';
import { fixture as stateBoard2024 } from './2024-primary-state-board.fixtures.ts';
import { fixture as stateBoard2026 } from './2026-primary-state-board.fixtures.ts';
import { fixture as stateBoard2028 } from './2028-primary-state-board.fixtures.ts';

export const TX_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  stateBoard2024,
  stateBoard2026,
  stateBoard2028,
];
