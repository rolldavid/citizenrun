// Every fixture of Idaho's special-district family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as may2025 } from './2025-may.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as calendar2027 } from './2027-calendar.fixtures.ts';

/** The fixtures the family test runs on the federal holiday list; no date of them is rolled. */
export const ID_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  may2025,
  general2026,
  calendar2027,
];
