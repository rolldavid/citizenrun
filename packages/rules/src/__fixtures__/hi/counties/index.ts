// Every fixture of Hawaii's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as manual2022 } from './2022-candidates-manual.fixtures.ts';
import { fixture as proclamation2022 } from './2022-proclamation.fixtures.ts';
import { fixture as manual2024 } from './2024-candidates-manual.fixtures.ts';
import { fixture as proclamation2024 } from './2024-proclamation.fixtures.ts';
import { fixture as manual2026 } from './2026-candidates-manual.fixtures.ts';
import { fixture as proclamation2026 } from './2026-proclamation.fixtures.ts';

export const HI_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  manual2022,
  proclamation2022,
  manual2024,
  proclamation2024,
  manual2026,
  proclamation2026,
];

/**
 * The cases whose published date moved over a Hawaii holiday the federal list lacks: none. The one
 * published move, the 2026 opening on Monday, February 2, is over a weekend.
 */
export const HI_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
