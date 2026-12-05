// Every fixture of Mississippi's special-district family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as levee2022 } from './2022-levee.fixtures.ts';
import { fixture as levee2024 } from './2024-levee.fixtures.ts';
import { fixture as ymdLevee2024 } from './2024-ymd-levee.fixtures.ts';
import { fixture as levee2026 } from './2026-levee.fixtures.ts';
import { fixture as leveeStatute2028 } from './2028-levee-statute.fixtures.ts';
import { fixture as ymdLeveeStatute2028 } from './2028-ymd-levee-statute.fixtures.ts';
import { fixture as ymdLeveeStatute2032 } from './2032-ymd-levee-statute.fixtures.ts';

/** The fixtures from the Secretary of State's published calendars. */
export const MS_SPECIAL_DISTRICTS_PUBLISHED_FIXTURES: readonly RulesFixture[] = [
  levee2022,
  levee2024,
  ymdLevee2024,
  levee2026,
];

/**
 * The statute cases (D-967, D-969): each case is marked `statute_case: true` and worked by hand from
 * its statute for a year no calendar has published yet.
 */
export const MS_SPECIAL_DISTRICTS_STATUTE_FIXTURES: readonly RulesFixture[] = [
  leveeStatute2028,
  ymdLeveeStatute2028,
  ymdLeveeStatute2032,
];

/** The fixtures the family test runs on the federal holiday list. */
export const MS_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  ...MS_SPECIAL_DISTRICTS_PUBLISHED_FIXTURES,
  ...MS_SPECIAL_DISTRICTS_STATUTE_FIXTURES,
];

/** No published date of this family moved over a Mississippi holiday the federal list lacks. */
export const MS_SPECIAL_DISTRICTS_STATE_FIXTURES: readonly RulesFixture[] = [];

export { MS_SPECIAL_DISTRICTS_DECLARED_RULES } from './declarations.ts';
