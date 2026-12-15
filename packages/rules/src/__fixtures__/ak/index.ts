// Every Alaska fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (AS 44.12.010).
import type { RulesFixture } from '../../types.ts';
import { AK_COUNTIES_FIXTURES, AK_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { AK_COURTS_DECLARED_RULES, AK_COURTS_FIXTURES } from './courts/index.ts';
import { AK_MUNICIPAL_FIXTURES, AK_MUNICIPAL_STATE_TEST_CASES } from './municipal/index.ts';
import { AK_PARTY_FIXTURES } from './party/index.ts';
import { AK_SCHOOLS_DECLARED_RULES, AK_SCHOOLS_FIXTURES } from './schools/index.ts';
import {
  AK_SPECIAL_DISTRICTS_FIXTURES,
  AK_SPECIAL_DISTRICTS_STATE_FIXTURES,
} from './special-districts/index.ts';
import { AK_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  AK_COUNTIES_FIXTURES,
  AK_COUNTIES_STATE_TEST_CASES,
  AK_COURTS_DECLARED_RULES,
  AK_COURTS_FIXTURES,
  AK_MUNICIPAL_FIXTURES,
  AK_MUNICIPAL_STATE_TEST_CASES,
  AK_PARTY_FIXTURES,
  AK_SCHOOLS_DECLARED_RULES,
  AK_SCHOOLS_FIXTURES,
  AK_SPECIAL_DISTRICTS_FIXTURES,
  AK_SPECIAL_DISTRICTS_STATE_FIXTURES,
  AK_STATEWIDE_FIXTURES,
};

/** Every fixture of every family, in the family order. */
export const AK_FIXTURES: readonly RulesFixture[] = [
  ...AK_STATEWIDE_FIXTURES,
  ...AK_COUNTIES_FIXTURES,
  ...AK_MUNICIPAL_FIXTURES,
  ...AK_SCHOOLS_FIXTURES,
  ...AK_SPECIAL_DISTRICTS_FIXTURES,
  ...AK_SPECIAL_DISTRICTS_STATE_FIXTURES,
  ...AK_COURTS_FIXTURES,
  ...AK_PARTY_FIXTURES,
];

/**
 * Every case the families left for the state test: none. No published date of any family moved
 * over an Alaska holiday the federal list lacks.
 */
export const AK_STATE_TEST_CASES: readonly string[] = [
  ...AK_COUNTIES_STATE_TEST_CASES,
  ...AK_MUNICIPAL_STATE_TEST_CASES,
];
