// Every Massachusetts fixture, by office family in the family order (statewide, counties,
// municipal, schools, special districts, courts, party; D-950). The state test runs them all
// through the composed module with the state's own holidays.
import type { RulesFixture } from '../../types.ts';
import {
  MA_COUNTIES_DECLARED_RULES,
  MA_COUNTIES_FIXTURES,
  MA_COUNTIES_STATE_TEST_CASES,
} from './counties/index.ts';
import { MA_COURTS_FIXTURES } from './courts/index.ts';
import { MA_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { MA_PARTY_FIXTURES, MA_PARTY_STATE_TEST_CASES } from './party/index.ts';
import { MA_SCHOOLS_FIXTURES } from './schools/index.ts';
import { MA_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import {
  MA_STATEWIDE_DECLARED_RULES,
  MA_STATEWIDE_FIXTURES,
  MA_STATEWIDE_STATE_TEST_CASES,
} from './statewide/index.ts';

export {
  MA_COUNTIES_DECLARED_RULES,
  MA_COUNTIES_FIXTURES,
  MA_COUNTIES_STATE_TEST_CASES,
  MA_COURTS_FIXTURES,
  MA_MUNICIPAL_FIXTURES,
  MA_PARTY_FIXTURES,
  MA_PARTY_STATE_TEST_CASES,
  MA_SCHOOLS_FIXTURES,
  MA_SPECIAL_DISTRICTS_FIXTURES,
  MA_STATEWIDE_DECLARED_RULES,
  MA_STATEWIDE_FIXTURES,
  MA_STATEWIDE_STATE_TEST_CASES,
};

/** Every published fixture of every family, in the family order. */
export const MA_FIXTURES: readonly RulesFixture[] = [
  ...MA_STATEWIDE_FIXTURES,
  ...MA_COUNTIES_FIXTURES,
  ...MA_MUNICIPAL_FIXTURES,
  ...MA_SCHOOLS_FIXTURES,
  ...MA_SPECIAL_DISTRICTS_FIXTURES,
  ...MA_COURTS_FIXTURES,
  ...MA_PARTY_FIXTURES,
];
