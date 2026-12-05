// Every fixture of Mississippi's special-district family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as levee2022 } from './2022-levee.fixtures.ts';
import { fixture as levee2024 } from './2024-levee.fixtures.ts';
import { fixture as ymdLevee2024 } from './2024-ymd-levee.fixtures.ts';
import { fixture as levee2026 } from './2026-levee.fixtures.ts';

/** The fixtures the family test runs on the federal holiday list. */
export const MS_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  levee2022,
  levee2024,
  ymdLevee2024,
  levee2026,
];

/** No published date of this family moved over a Mississippi holiday the federal list lacks. */
export const MS_SPECIAL_DISTRICTS_STATE_FIXTURES: readonly RulesFixture[] = [];
