// Every fixture of Alaska's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as anchorage2024 } from './2024-anchorage.fixtures.ts';
import { fixture as juneau2024 } from './2024-juneau.fixtures.ts';
import { fixture as regular2024 } from './2024-regular.fixtures.ts';
import { fixture as anchorage2025 } from './2025-anchorage.fixtures.ts';
import { fixture as juneau2025 } from './2025-juneau.fixtures.ts';
import { fixture as regular2025 } from './2025-regular.fixtures.ts';
import { fixture as anchorage2026 } from './2026-anchorage.fixtures.ts';
import { fixture as juneau2026 } from './2026-juneau.fixtures.ts';
import { fixture as regular2026 } from './2026-regular.fixtures.ts';

export const AK_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  anchorage2024,
  juneau2024,
  regular2024,
  anchorage2025,
  juneau2025,
  regular2025,
  anchorage2026,
  juneau2026,
  regular2026,
];

/**
 * The cases whose published date moved over an Alaska holiday the federal list lacks: none. The
 * family's fixtures hold election dates only; the code fixes no filing date for a city office.
 */
export const AK_MUNICIPAL_STATE_TEST_CASES: readonly string[] = [];
