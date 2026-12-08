// Every fixture of New York's party family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as primary2022 } from './2022-primary-party.fixtures.ts';
import { fixture as primary2024 } from './2024-primary-party.fixtures.ts';
import { fixture as stateBoard2024 } from './2024-state-board.fixtures.ts';
import { fixture as primary2026 } from './2026-primary-party.fixtures.ts';
import { fixture as stateBoard2026 } from './2026-state-board.fixtures.ts';

export const NY_PARTY_FIXTURES: readonly RulesFixture[] = [
  primary2022,
  primary2024,
  stateBoard2024,
  primary2026,
  stateBoard2026,
];
