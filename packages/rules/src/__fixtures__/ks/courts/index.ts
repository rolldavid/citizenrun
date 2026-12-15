// Every fixture of Kansas's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as guide2022 } from './2022-guide.fixtures.ts';
import { fixture as retention2022 } from './2022-retention.fixtures.ts';
import { fixture as filing2024 } from './2024-filing.fixtures.ts';
import { fixture as saline2024 } from './2024-saline.fixtures.ts';
import { fixture as candidates2026 } from './2026-candidates.fixtures.ts';
import { fixture as saline2026 } from './2026-saline.fixtures.ts';

export const KS_COURTS_FIXTURES: readonly RulesFixture[] = [
  guide2022,
  retention2022,
  filing2024,
  saline2024,
  candidates2026,
  saline2026,
];

/**
 * The cases whose published date moved over a Kansas holiday the federal list lacks: none. The only
 * moved date is June 1, 2024, a Saturday, which both lists treat alike.
 */
export const KS_COURTS_STATE_TEST_CASES: readonly string[] = [];
