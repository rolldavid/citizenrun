// Every fixture of Tennessee's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as august2022 } from './2022-august.fixtures.ts';
import { fixture as primary2022 } from './2022-county-primary.fixtures.ts';
import { fixture as august2024 } from './2024-august.fixtures.ts';
import { fixture as primary2024 } from './2024-county-primary.fixtures.ts';
import { fixture as august2026 } from './2026-august.fixtures.ts';
import { fixture as primary2026 } from './2026-county-primary.fixtures.ts';

export const TN_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  august2022,
  primary2022,
  august2024,
  primary2024,
  august2026,
  primary2026,
];

/**
 * The cases whose published date moved over a Tennessee holiday the federal list lacks: none, since
 * no qualifying deadline of these calendars moved (README "Rules parts" item 4).
 */
export const TN_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
