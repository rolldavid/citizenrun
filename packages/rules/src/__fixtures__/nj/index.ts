// Every New Jersey fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (R.S.36:1-1).
import type { RulesFixture } from '../../types.ts';
import { NJ_COUNTIES_FIXTURES, NJ_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { NJ_COURTS_FIXTURES } from './courts/index.ts';
import { NJ_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { NJ_PARTY_FIXTURES } from './party/index.ts';
import { NJ_SCHOOLS_FIXTURES } from './schools/index.ts';
import {
  NJ_SPECIAL_DISTRICTS_FIXTURES,
  NJ_SPECIAL_DISTRICTS_STATE_FIXTURES,
} from './special-districts/index.ts';
import { NJ_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  NJ_COUNTIES_FIXTURES,
  NJ_COUNTIES_STATE_TEST_CASES,
  NJ_COURTS_FIXTURES,
  NJ_MUNICIPAL_FIXTURES,
  NJ_PARTY_FIXTURES,
  NJ_SCHOOLS_FIXTURES,
  NJ_SPECIAL_DISTRICTS_FIXTURES,
  NJ_SPECIAL_DISTRICTS_STATE_FIXTURES,
  NJ_STATEWIDE_FIXTURES,
};

/** Every published fixture of every family, in the family order. */
export const NJ_FIXTURES: readonly RulesFixture[] = [
  ...NJ_STATEWIDE_FIXTURES,
  ...NJ_COUNTIES_FIXTURES,
  ...NJ_MUNICIPAL_FIXTURES,
  ...NJ_SCHOOLS_FIXTURES,
  ...NJ_SPECIAL_DISTRICTS_FIXTURES,
  ...NJ_SPECIAL_DISTRICTS_STATE_FIXTURES,
  ...NJ_COURTS_FIXTURES,
  ...NJ_PARTY_FIXTURES,
];
