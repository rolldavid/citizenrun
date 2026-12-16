// Every Connecticut fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (Conn. Gen. Stat. § 1-4).
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../types.ts';
import { CT_COUNTIES_FIXTURES, CT_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import {
  CT_COURTS_DECLARED_RULES,
  CT_COURTS_FIXTURES,
  CT_COURTS_STATE_TEST_CASES,
} from './courts/index.ts';
import {
  CT_MUNICIPAL_DECLARED_RULES,
  CT_MUNICIPAL_FIXTURES,
  CT_MUNICIPAL_STATE_TEST_CASES,
} from './municipal/index.ts';
import {
  CT_PARTY_DECLARED_RULES,
  CT_PARTY_FIXTURES,
  CT_PARTY_STATE_TEST_CASES,
} from './party/index.ts';
import {
  CT_SCHOOLS_DECLARED_RULES,
  CT_SCHOOLS_FIXTURES,
  CT_SCHOOLS_STATE_TEST_CASES,
} from './schools/index.ts';
import {
  CT_SPECIAL_DISTRICTS_FIXTURES,
  CT_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from './special-districts/index.ts';
import {
  CT_STATEWIDE_DECLARED_RULES,
  CT_STATEWIDE_FIXTURES,
  CT_STATEWIDE_STATE_TEST_CASES,
} from './statewide/index.ts';

export {
  CT_COUNTIES_FIXTURES,
  CT_COURTS_DECLARED_RULES,
  CT_COURTS_FIXTURES,
  CT_MUNICIPAL_DECLARED_RULES,
  CT_MUNICIPAL_FIXTURES,
  CT_PARTY_DECLARED_RULES,
  CT_PARTY_FIXTURES,
  CT_SCHOOLS_DECLARED_RULES,
  CT_SCHOOLS_FIXTURES,
  CT_SPECIAL_DISTRICTS_FIXTURES,
  CT_STATEWIDE_DECLARED_RULES,
  CT_STATEWIDE_FIXTURES,
};

/** Every fixture of every family, in the family order. */
export const CT_FIXTURES: readonly RulesFixture[] = [
  ...CT_STATEWIDE_FIXTURES,
  ...CT_COUNTIES_FIXTURES,
  ...CT_MUNICIPAL_FIXTURES,
  ...CT_SCHOOLS_FIXTURES,
  ...CT_SPECIAL_DISTRICTS_FIXTURES,
  ...CT_COURTS_FIXTURES,
  ...CT_PARTY_FIXTURES,
];

/** Every family's roll declarations, in the family order (the counties and special districts declare none). */
export const CT_DECLARED_RULES: readonly RuleDeclaration[] = [
  ...CT_STATEWIDE_DECLARED_RULES,
  ...CT_MUNICIPAL_DECLARED_RULES,
  ...CT_SCHOOLS_DECLARED_RULES,
  ...CT_COURTS_DECLARED_RULES,
  ...CT_PARTY_DECLARED_RULES,
];

/**
 * Every case the families left for the state test: none. Each family test already runs on
 * Connecticut's own holidays or has no fixture, so no published date waits on the state's list.
 */
export const CT_STATE_TEST_CASES: readonly string[] = [
  ...CT_STATEWIDE_STATE_TEST_CASES,
  ...CT_COUNTIES_STATE_TEST_CASES,
  ...CT_MUNICIPAL_STATE_TEST_CASES,
  ...CT_SCHOOLS_STATE_TEST_CASES,
  ...CT_SPECIAL_DISTRICTS_STATE_TEST_CASES,
  ...CT_COURTS_STATE_TEST_CASES,
  ...CT_PARTY_STATE_TEST_CASES,
];
