// Every fixture of Alaska's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as regular2024 } from './2024-regular.fixtures.ts';
import { fixture as regular2025 } from './2025-regular.fixtures.ts';
import { fixture as ketchikan2026 } from './2026-ketchikan.fixtures.ts';
import { fixture as regular2026 } from './2026-regular.fixtures.ts';

export const AK_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  regular2024,
  regular2025,
  ketchikan2026,
  regular2026,
];

/**
 * The cases whose published date moved over an Alaska holiday the federal list lacks: none. The
 * family's fixtures hold election dates only; the code fixes no filing date for a city office.
 */
export const AK_MUNICIPAL_STATE_TEST_CASES: readonly string[] = [];
