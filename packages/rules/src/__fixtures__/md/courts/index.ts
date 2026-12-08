// Every fixture of Maryland's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as courts2018, STATE_TEST_CASES as cases2018 } from './2018-gubernatorial.fixtures.ts';
import { fixture as courts2020, STATE_TEST_CASES as cases2020 } from './2020-presidential.fixtures.ts';
import { fixture as courts2022 } from './2022-gubernatorial.fixtures.ts';
import { fixture as courts2024 } from './2024-presidential.fixtures.ts';
import { fixture as courts2026 } from './2026-gubernatorial.fixtures.ts';
import { fixture as certificate2030 } from './2030-certificate-statute.fixtures.ts';

export const MD_COURTS_FIXTURES: readonly RulesFixture[] = [
  courts2018,
  courts2020,
  courts2022,
  courts2024,
  courts2026,
  certificate2030,
];

/**
 * The 2018 and 2020 filing cases, which the register package's state test runs with Maryland's
 * holidays: the family test's federal list starts in 2021.
 */
export const MD_COURTS_STATE_TEST_CASES: readonly RulesFixture['cases'][number][] = [
  ...cases2018,
  ...cases2020,
];
