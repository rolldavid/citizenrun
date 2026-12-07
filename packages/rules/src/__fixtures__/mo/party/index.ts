// Every fixture of Missouri's party family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as primary2022 } from './2022-primary-party.fixtures.ts';
import { fixture as primary2024 } from './2024-primary-party.fixtures.ts';
import { fixture as primary2026 } from './2026-primary-party.fixtures.ts';

export const MO_PARTY_FIXTURES: readonly RulesFixture[] = [primary2022, primary2024, primary2026];

/** The cases whose published date moved over a Missouri holiday the federal list lacks: none (D-950). */
export const MO_PARTY_STATE_TEST_CASES: readonly string[] = [];
