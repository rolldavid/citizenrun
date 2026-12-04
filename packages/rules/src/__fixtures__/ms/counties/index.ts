// Every fixture of Mississippi's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as stateCounty2019 } from './2019-state-county.fixtures.ts';
import { fixture as stateCounty2023 } from './2023-state-county.fixtures.ts';
import { fixture as electionCommission2024 } from './2024-election-commission.fixtures.ts';
import { fixture as stateCounty2027 } from './2027-state-county.fixtures.ts';

export const MS_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  stateCounty2019,
  stateCounty2023,
  electionCommission2024,
  stateCounty2027,
];

/**
 * Cases the family test leaves to the state test, which runs them with the state's holidays: the
 * 2019 cycle, which the federal holiday list (from 2021) does not reach. No published county
 * deadline has moved over a holiday.
 */
export const MS_COUNTIES_STATE_TEST_CASES: readonly string[] = [
  'ms-2019-primary-sheriff',
  'ms-2019-primary-supervisor',
  'ms-2019-general-sheriff',
  'ms-2019-general-supervisor',
];
