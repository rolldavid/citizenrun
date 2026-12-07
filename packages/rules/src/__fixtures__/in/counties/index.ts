// Every fixture of Indiana's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as primary2022 } from './2022-primary.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';

export const IN_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  general2022,
  primary2022,
  general2024,
  primary2024,
  general2026,
  primary2026,
];

/**
 * The cases whose published date moved over an Indiana holiday the federal list lacks: none. The
 * 2022 write-in deadline moved over Sunday, July 3 and the July 4 holiday, the 2024 petition
 * deadline over Sunday, June 30, and the 2026 write-in deadline over the observed Independence Day,
 * all on the federal list (README "Rules parts" item 4).
 */
export const IN_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
