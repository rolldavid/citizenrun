// Every fixture of Wyoming's party family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as primary2022 } from './2022-primary-party.fixtures.ts';
import { fixture as primary2024 } from './2024-primary-party.fixtures.ts';
import { fixture as form2026 } from './2026-precinct-application.fixtures.ts';
import { fixture as primary2026 } from './2026-primary-party.fixtures.ts';

export const WY_PARTY_FIXTURES: readonly RulesFixture[] = [
  primary2022,
  primary2024,
  form2026,
  primary2026,
];

/**
 * The cases whose published date moved over a Wyoming holiday the federal list lacks: none. No date
 * of the documents this family reproduces moved.
 */
export const WY_PARTY_STATE_TEST_CASES: readonly string[] = [];
