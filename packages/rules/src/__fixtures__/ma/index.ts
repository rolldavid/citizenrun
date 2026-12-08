// Every Massachusetts fixture, by office family in the family order (statewide, counties,
// municipal, schools, special districts, courts, party; D-950). The state test runs them all
// through the composed module with the state's own holidays. The counties family's 2024 statute
// cases (D-969) are kept apart from the published fixtures, as the family keeps them.
import type { RulesFixture } from '../../types.ts';
import {
  MA_COUNTIES_DECLARED_RULES,
  MA_COUNTIES_FIXTURES,
  MA_COUNTIES_STATE_TEST_CASES,
  MA_COUNTIES_STATUTE_CASES,
} from './counties/index.ts';
import { MA_COURTS_FIXTURES } from './courts/index.ts';
import { MA_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { MA_PARTY_FIXTURES, MA_PARTY_STATE_TEST_CASES } from './party/index.ts';
import { MA_SCHOOLS_FIXTURES } from './schools/index.ts';
import { MA_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { MA_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  MA_COUNTIES_DECLARED_RULES,
  MA_COUNTIES_FIXTURES,
  MA_COUNTIES_STATE_TEST_CASES,
  MA_COUNTIES_STATUTE_CASES,
  MA_COURTS_FIXTURES,
  MA_MUNICIPAL_FIXTURES,
  MA_PARTY_FIXTURES,
  MA_PARTY_STATE_TEST_CASES,
  MA_SCHOOLS_FIXTURES,
  MA_SPECIAL_DISTRICTS_FIXTURES,
  MA_STATEWIDE_FIXTURES,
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
