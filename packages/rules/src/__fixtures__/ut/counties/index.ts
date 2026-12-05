// Every fixture of Utah's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2020 } from './2020-general.fixtures.ts';
import { fixture as regular2022 } from './2022-regular.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as regular2024 } from './2024-regular.fixtures.ts';
import { fixture as calendar2026 } from './2026-general-calendar.fixtures.ts';
import { fixture as regular2026 } from './2026-regular.fixtures.ts';

export const UT_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  general2020,
  regular2022,
  general2024,
  regular2024,
  calendar2026,
  regular2026,
];

/**
 * Cases the family test leaves to the state test, which runs them with Utah's holidays: the 2020
 * general election's, which the federal holiday list (from 2021) does not reach, and the
 * unaffiliated deadlines that moved over Utah's Monday Juneteenth (June 17, 2024 and June 15,
 * 2026), which the federal list lacks.
 */
export const UT_COUNTIES_STATE_TEST_CASES: readonly string[] = [
  'ut-2020-general-county-treasurer-unaffiliated',
  'ut-2020-general-county-treasurer-write-in',
  'ut-2024-general-county-treasurer-unaffiliated',
  'ut-2026-general-county-commission-unaffiliated',
  'ut-2026-general-county-assessor-unaffiliated',
  'ut-2026-general-county-attorney-unaffiliated',
  'ut-2026-general-county-auditor-unaffiliated',
  'ut-2026-general-county-clerk-unaffiliated',
  'ut-2026-general-sheriff-unaffiliated',
  'ut-2026-general-county-treasurer-unaffiliated',
];
