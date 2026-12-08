// Every fixture of Massachusetts's party family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as presidential2016 } from './2016-presidential-primary.fixtures.ts';
import { fixture as presidential2020 } from './2020-presidential-primary.fixtures.ts';
import { fixture as presidential2024 } from './2024-presidential-primary.fixtures.ts';
import { fixture as state2026 } from './2026-state-primary.fixtures.ts';

export const MA_PARTY_FIXTURES: readonly RulesFixture[] = [
  presidential2016,
  presidential2020,
  presidential2024,
  state2026,
];

/** The cases whose published date moved over a Massachusetts holiday the federal list lacks: none (D-950). */
export const MA_PARTY_STATE_TEST_CASES: readonly string[] = [];
