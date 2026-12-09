// Every fixture of South Carolina's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as courts2018 } from './2018-courts.fixtures.ts';
import { fixture as courts2022 } from './2022-courts.fixtures.ts';
import { fixture as courts2024 } from './2024-courts.fixtures.ts';
import { fixture as courts2026 } from './2026-courts.fixtures.ts';

export const SC_COURTS_FIXTURES: readonly RulesFixture[] = [
  courts2018,
  courts2022,
  courts2024,
  courts2026,
];

/**
 * The cases the register package's state test runs with South Carolina's holidays: the 2018
 * petition's roll off Sunday 15 July is proved on the holidays of 2018, which the family test's
 * federal list does not serve.
 */
export const SC_COURTS_STATE_TEST_CASES: readonly string[] = ['sc-2018-general-probate'];
