// Every fixture of South Dakota's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as municipal2024 } from './2024-municipal.fixtures.ts';
import { fixture as municipal2025 } from './2025-municipal.fixtures.ts';
import { fixture as citySchool2026 } from './2026-city-school.fixtures.ts';
import { fixture as citySchool2027 } from './2027-city-school.fixtures.ts';

export const SD_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  municipal2024,
  municipal2025,
  citySchool2026,
  citySchool2027,
];
