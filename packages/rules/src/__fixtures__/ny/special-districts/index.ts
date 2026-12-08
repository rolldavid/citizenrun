// Every fixture of New York's special-district family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as fire2024 } from './2024-fire-district.fixtures.ts';
import { fixture as fire2025 } from './2025-fire-district.fixtures.ts';
import { fixture as fire2026 } from './2026-fire-district.fixtures.ts';

/** The fixtures the family test runs on the federal holiday list; no date of theirs moved. */
export const NY_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  fire2024,
  fire2025,
  fire2026,
];

/** No published date of this family moved over a New York holiday the federal list lacks. */
export const NY_SPECIAL_DISTRICTS_STATE_FIXTURES: readonly RulesFixture[] = [];
