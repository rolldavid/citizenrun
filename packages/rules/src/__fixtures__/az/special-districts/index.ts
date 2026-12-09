// Every fixture of Arizona's special-district family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as writeIn2022 } from './2022-write-in.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as writeIn2024 } from './2024-write-in.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as writeIn2026 } from './2026-write-in.fixtures.ts';

/** The fixtures the family test runs on the federal holiday list; no date of them is rolled. */
export const AZ_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  general2022,
  writeIn2022,
  general2024,
  writeIn2024,
  general2026,
  writeIn2026,
];
