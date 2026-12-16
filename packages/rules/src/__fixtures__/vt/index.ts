// Every Vermont fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (1 V.S.A. § 371(a)).
import type { RulesFixture } from '../../types.ts';
import { VT_COUNTIES_FIXTURES, VT_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { VT_COURTS_FIXTURES, VT_COURTS_STATE_TEST_CASES } from './courts/index.ts';
import { VT_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { VT_PARTY_FIXTURES } from './party/index.ts';
import { VT_SCHOOLS_DECLARED_RULES, VT_SCHOOLS_FIXTURES } from './schools/index.ts';
import { VT_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { VT_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  VT_COUNTIES_FIXTURES,
  VT_COURTS_FIXTURES,
  VT_MUNICIPAL_FIXTURES,
  VT_PARTY_FIXTURES,
  VT_SCHOOLS_DECLARED_RULES,
  VT_SCHOOLS_FIXTURES,
  VT_SPECIAL_DISTRICTS_FIXTURES,
  VT_STATEWIDE_FIXTURES,
};

/** Every fixture of every family, in the family order. */
export const VT_FIXTURES: readonly RulesFixture[] = [
  ...VT_STATEWIDE_FIXTURES,
  ...VT_COUNTIES_FIXTURES,
  ...VT_MUNICIPAL_FIXTURES,
  ...VT_SCHOOLS_FIXTURES,
  ...VT_SPECIAL_DISTRICTS_FIXTURES,
  ...VT_COURTS_FIXTURES,
  ...VT_PARTY_FIXTURES,
];

/**
 * Every case the families left for the state test: none. No published date of any family moved
 * over a Vermont holiday the federal list lacks.
 */
export const VT_STATE_TEST_CASES: readonly string[] = [
  ...VT_COUNTIES_STATE_TEST_CASES,
  ...VT_COURTS_STATE_TEST_CASES,
];
