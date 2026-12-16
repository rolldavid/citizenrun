// Every fixture of Kansas's party family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as primary2020 } from './2020-primary-party.fixtures.ts';
import { fixture as primary2024 } from './2024-primary-party.fixtures.ts';
import { fixture as primary2026 } from './2026-primary-party.fixtures.ts';

export const KS_PARTY_FIXTURES: readonly RulesFixture[] = [primary2020, primary2024, primary2026];

/** The cases whose published date moved over a Kansas holiday the federal list lacks: none (D-950). */
export const KS_PARTY_STATE_TEST_CASES: readonly string[] = [];
