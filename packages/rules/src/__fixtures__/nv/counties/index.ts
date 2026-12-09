// Every fixture of Nevada's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as primary2022 } from './2022-primary.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';

export const NV_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  general2022,
  primary2022,
  general2024,
  primary2024,
  general2026,
  primary2026,
];

export { NV_COUNTIES_STATUTE_CASES } from './statute-cases.ts';

/**
 * The cases whose published date moved over a Nevada holiday the federal list lacks: none. The one
 * moved date, the 2026 independent petition deadline, moved over Juneteenth, which both lists hold
 * (NRS 236.015, 5 U.S.C. 6103).
 */
export const NV_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
