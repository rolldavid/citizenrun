// Every fixture of New York's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as erie2023 } from './2023-erie.fixtures.ts';
import { fixture as erie2024 } from './2024-erie.fixtures.ts';
import { fixture as stateBoard2024 } from './2024-state-board.fixtures.ts';
import { fixture as erie2025 } from './2025-erie.fixtures.ts';
import { fixture as erie2026 } from './2026-erie.fixtures.ts';
import { fixture as stateBoard2026 } from './2026-state-board.fixtures.ts';
import { fixture as tompkins2026 } from './2026-tompkins.fixtures.ts';

export const NY_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  erie2023,
  erie2024,
  stateBoard2024,
  erie2025,
  erie2026,
  stateBoard2026,
  tompkins2026,
];

/**
 * The cases whose published date moved over a New York holiday the federal list lacks: none, since
 * no published date of these calendars moved (README "Rules parts" item 4).
 */
export const NY_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
