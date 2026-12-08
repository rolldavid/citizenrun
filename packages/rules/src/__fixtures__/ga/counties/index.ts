// Every fixture of Georgia's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as qualifying2024 } from './2024-qualifying.fixtures.ts';
import { fixture as rockdale2024 } from './2024-qualifying-rockdale.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-general-primary.fixtures.ts';

export const GA_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  general2022,
  general2024,
  qualifying2024,
  rockdale2024,
  primary2026,
  general2026,
];

/**
 * The cases whose published date moved over a Georgia holiday the federal list lacks: none, since
 * no date of these calendars moved (README "Rules parts" item 4).
 */
export const GA_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
