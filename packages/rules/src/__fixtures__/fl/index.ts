// Every Florida fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (s. 683.01, F.S.).
import type { RulesFixture } from '../../types.ts';
import { FL_COUNTIES_FIXTURES, FL_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { FL_COURTS_FIXTURES, FL_COURTS_STATE_TEST_CASES } from './courts/index.ts';
import { FL_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { FL_PARTY_FIXTURES, FL_PARTY_STATE_TEST_CASES } from './party/index.ts';
import {
  FL_SCHOOLS_DECLARED_RULES,
  FL_SCHOOLS_FIXTURES,
  FL_SCHOOLS_STATE_TEST_CASES,
  flSchoolsStateDeclaredRules,
} from './schools/index.ts';
import {
  FL_SPECIAL_DISTRICTS_DECLARED_RULES,
  FL_SPECIAL_DISTRICTS_FIXTURES,
  FL_SPECIAL_DISTRICTS_STATE_DECLARED_RULES,
  FL_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from './special-districts/index.ts';
import { FL_STATEWIDE_FEDERAL_FIXTURES, FL_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  FL_COUNTIES_FIXTURES,
  FL_COUNTIES_STATE_TEST_CASES,
  FL_COURTS_FIXTURES,
  FL_COURTS_STATE_TEST_CASES,
  FL_MUNICIPAL_FIXTURES,
  FL_PARTY_FIXTURES,
  FL_PARTY_STATE_TEST_CASES,
  FL_SCHOOLS_DECLARED_RULES,
  FL_SCHOOLS_FIXTURES,
  FL_SCHOOLS_STATE_TEST_CASES,
  FL_SPECIAL_DISTRICTS_DECLARED_RULES,
  FL_SPECIAL_DISTRICTS_FIXTURES,
  FL_SPECIAL_DISTRICTS_STATE_DECLARED_RULES,
  FL_SPECIAL_DISTRICTS_STATE_TEST_CASES,
  FL_STATEWIDE_FEDERAL_FIXTURES,
  FL_STATEWIDE_FIXTURES,
  flSchoolsStateDeclaredRules,
};

/**
 * Every fixture of every family that runs through the shared checker, in the family order. The
 * statewide family's federal fixtures (`FL_STATEWIDE_FEDERAL_FIXTURES`) are held out: their rules
 * have no declaration yet, and the state test checks them on their own.
 */
export const FL_FIXTURES: readonly RulesFixture[] = [
  ...FL_STATEWIDE_FIXTURES,
  ...FL_COUNTIES_FIXTURES,
  ...FL_MUNICIPAL_FIXTURES,
  ...FL_SCHOOLS_FIXTURES,
  ...FL_SPECIAL_DISTRICTS_FIXTURES,
  ...FL_COURTS_FIXTURES,
  ...FL_PARTY_FIXTURES,
];

/** Every case the families left for the state test: the schools family's four 2020 cases. */
export const FL_STATE_TEST_CASES: readonly string[] = [
  ...FL_COUNTIES_STATE_TEST_CASES,
  ...FL_SCHOOLS_STATE_TEST_CASES,
  ...FL_SPECIAL_DISTRICTS_STATE_TEST_CASES,
  ...FL_COURTS_STATE_TEST_CASES,
  ...FL_PARTY_STATE_TEST_CASES,
];
