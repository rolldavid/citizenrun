// Every fixture of Florida's party family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as calendar2020 } from './2020-calendar.fixtures.ts';
import { fixture as miamiDade2020 } from './2020-miami-dade.fixtures.ts';
import { fixture as democratic2024 } from './2024-miami-dade-democratic.fixtures.ts';
import { fixture as republican2024 } from './2024-miami-dade-republican.fixtures.ts';
import { fixture as calendar2026 } from './2026-calendar.fixtures.ts';

export const FL_PARTY_FIXTURES: readonly RulesFixture[] = [
  calendar2020,
  miamiDade2020,
  democratic2024,
  republican2024,
  calendar2026,
];

/**
 * The cases whose published date moved over a Florida holiday the federal list lacks: none. The
 * family test runs with Florida's own holidays (s. 683.01), so it needs no case held for the state
 * test (D-950).
 */
export const FL_PARTY_STATE_TEST_CASES: readonly string[] = [];
