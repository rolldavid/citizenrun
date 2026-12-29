// Every fixture of Missouri's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as primary2022 } from './2022-primary.fixtures.ts';
import { fixture as april2024 } from './2024-april.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as april2025 } from './2025-april.fixtures.ts';
import { fixture as april2026 } from './2026-april.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';
import { fixture as april2027 } from './2027-april.fixtures.ts';

export const MO_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  general2022,
  primary2022,
  april2024,
  general2024,
  primary2024,
  april2025,
  april2026,
  general2026,
  primary2026,
  april2027,
];

/**
 * The cases whose published date moved over a Missouri holiday the federal list lacks: none. No
 * published date of these calendars moved (D-950).
 */
export const MO_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
