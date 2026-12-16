// Every fixture of Michigan's municipal family, in file-name order (PIPE-rules-fixtures rule 1). The
// published calendars are MI_MUNICIPAL_FIXTURES; the hand-worked statute cases (D-969) are apart.
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as city2025 } from './2025-city.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as cityStatute2029 } from './2029-city-statute.fixtures.ts';
import { fixture as townshipStatute2032 } from './2032-township-statute.fixtures.ts';

export const MI_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  general2022,
  general2024,
  city2025,
  general2026,
];

export const MI_MUNICIPAL_STATUTE_CASES: readonly RulesFixture[] = [
  cityStatute2029,
  townshipStatute2032,
];
