// Every fixture of Minnesota's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as stateElections2022 } from './2022-state-elections.fixtures.ts';
import { fixture as stateElections2024 } from './2024-state-elections.fixtures.ts';
import { fixture as stateElections2026 } from './2026-state-elections.fixtures.ts';

export const MN_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  stateElections2022,
  stateElections2024,
  stateElections2026,
];
