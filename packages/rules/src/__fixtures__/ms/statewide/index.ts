// Every fixture of Mississippi's statewide family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as state2023 } from './2023-state.fixtures.ts';
import { fixture as federal2024 } from './2024-federal.fixtures.ts';
import { fixture as federal2026 } from './2026-federal.fixtures.ts';
import { fixture as state2027 } from './2027-state.fixtures.ts';

export const MS_STATEWIDE_FIXTURES: readonly RulesFixture[] = [
  state2023,
  federal2024,
  federal2026,
  state2027,
];
