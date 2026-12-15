// Every fixture of Alaska's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as anchorage2024 } from './2024-anchorage.fixtures.ts';
import { fixture as juneau2024 } from './2024-juneau.fixtures.ts';
import { fixture as anchorage2025 } from './2025-anchorage.fixtures.ts';
import { fixture as anchorage2026 } from './2026-anchorage.fixtures.ts';
import { fixture as fairbanks2026 } from './2026-fairbanks.fixtures.ts';
import { fixture as juneau2026 } from './2026-juneau.fixtures.ts';
import { fixture as matsu2026 } from './2026-matsu.fixtures.ts';
import { fixture as anchorage2027 } from './2027-anchorage.fixtures.ts';

export const AK_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  anchorage2024,
  juneau2024,
  anchorage2025,
  anchorage2026,
  fairbanks2026,
  juneau2026,
  matsu2026,
  anchorage2027,
];

/**
 * The cases whose published date moved over an Alaska holiday the federal list lacks: none. No
 * published date of this family moved.
 */
export const AK_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
