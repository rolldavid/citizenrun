// Every fixture of Montana's special-district family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as district2023 } from './2023-special-district.fixtures.ts';
import { fixture as election2024 } from './2024-special-district-election.fixtures.ts';
import { fixture as filing2024 } from './2024-special-district-filing.fixtures.ts';
import { fixture as district2025 } from './2025-special-district.fixtures.ts';
import { fixture as conservation2026 } from './2026-conservation.fixtures.ts';
import { fixture as district2026 } from './2026-special-district.fixtures.ts';

/** The fixtures the family test runs on the federal holiday list; each roll is off a Sunday. */
export const MT_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  district2023,
  election2024,
  filing2024,
  district2025,
  conservation2026,
  district2026,
];
