// Every fixture of Texas's special-district family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as may2022 } from './2022-may-districts.fixtures.ts';
import { fixture as may2024 } from './2024-may-districts.fixtures.ts';
import { fixture as may2026 } from './2026-may-districts.fixtures.ts';
import { fixture as may2028 } from './2028-may-districts.fixtures.ts';

/** The fixtures the family test runs with Texas's holidays (Election Code § 1.006). */
export const TX_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  may2022,
  may2024,
  may2026,
  may2028,
];
