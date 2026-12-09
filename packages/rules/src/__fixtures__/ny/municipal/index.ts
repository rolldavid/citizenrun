// Every fixture of New York's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as political2023 } from './2023-political-calendar.fixtures.ts';
import { fixture as village2024 } from './2024-village-election.fixtures.ts';
import { fixture as political2025 } from './2025-political-calendar.fixtures.ts';
import { fixture as village2025 } from './2025-village-election.fixtures.ts';
import { fixture as political2026 } from './2026-political-calendar.fixtures.ts';
import { fixture as stateBoard2026 } from './2026-state-board.fixtures.ts';
import { fixture as village2026 } from './2026-village-election.fixtures.ts';

export const NY_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  political2023,
  village2024,
  political2025,
  village2025,
  political2026,
  stateBoard2026,
  village2026,
];
