// Every fixture of New Jersey's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2023 } from './2023-general.fixtures.ts';
import { fixture as primary2023 } from './2023-primary.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as general2025 } from './2025-general.fixtures.ts';
import { fixture as primary2025 } from './2025-primary.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';
import { fixture as general2027 } from './2027-general.fixtures.ts';
import { fixture as primary2027 } from './2027-primary.fixtures.ts';

export const NJ_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  general2023,
  primary2023,
  general2024,
  primary2024,
  general2025,
  primary2025,
  general2026,
  primary2026,
  general2027,
  primary2027,
];

/**
 * The cases whose published date moved over a New Jersey holiday the federal list lacks: none, since
 * no published date of these timelines moved (README "Rules parts" item 4).
 */
export const NJ_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
