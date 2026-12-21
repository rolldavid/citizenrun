// Every fixture of Vermont's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as calendar2022 } from './2022-calendar.fixtures.ts';
import { fixture as calendar2024 } from './2024-calendar.fixtures.ts';
import { fixture as calendar2026 } from './2026-calendar.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';
import { fixture as statute2030 } from './2030-statute.fixtures.ts';

export const VT_COURTS_FIXTURES: readonly RulesFixture[] = [
  calendar2022,
  calendar2024,
  calendar2026,
  general2026,
  primary2026,
  statute2030,
];

/** No case's published date moved over a Vermont holiday the federal list lacks. */
export const VT_COURTS_STATE_TEST_CASES: readonly string[] = [];
