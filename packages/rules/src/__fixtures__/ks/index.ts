// Every Kansas fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (K.S.A. 35-107(a)).
import type { RulesFixture } from '../../types.ts';
import { KS_COUNTIES_FIXTURES, KS_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { KS_COURTS_FIXTURES, KS_COURTS_STATE_TEST_CASES } from './courts/index.ts';
import { KS_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { KS_PARTY_FIXTURES, KS_PARTY_STATE_TEST_CASES } from './party/index.ts';
import { KS_SCHOOLS_DECLARED_RULES, KS_SCHOOLS_FIXTURES } from './schools/index.ts';
import {
  KS_SPECIAL_DISTRICTS_DECLARED_RULES,
  KS_SPECIAL_DISTRICTS_FIXTURES,
  KS_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from './special-districts/index.ts';
import { KS_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  KS_COUNTIES_FIXTURES,
  KS_COUNTIES_STATE_TEST_CASES,
  KS_COURTS_FIXTURES,
  KS_COURTS_STATE_TEST_CASES,
  KS_MUNICIPAL_FIXTURES,
  KS_PARTY_FIXTURES,
  KS_PARTY_STATE_TEST_CASES,
  KS_SCHOOLS_DECLARED_RULES,
  KS_SCHOOLS_FIXTURES,
  KS_SPECIAL_DISTRICTS_DECLARED_RULES,
  KS_SPECIAL_DISTRICTS_FIXTURES,
  KS_SPECIAL_DISTRICTS_STATE_TEST_CASES,
  KS_STATEWIDE_FIXTURES,
};

/** Every fixture of every family, in the family order. */
export const KS_FIXTURES: readonly RulesFixture[] = [
  ...KS_STATEWIDE_FIXTURES,
  ...KS_COUNTIES_FIXTURES,
  ...KS_MUNICIPAL_FIXTURES,
  ...KS_SCHOOLS_FIXTURES,
  ...KS_SPECIAL_DISTRICTS_FIXTURES,
  ...KS_COURTS_FIXTURES,
  ...KS_PARTY_FIXTURES,
];

/**
 * Every case the families left for the state test: none. Each family's moved dates moved over a
 * weekend, which the federal list and Kansas's own treat alike.
 */
export const KS_STATE_TEST_CASES: readonly string[] = [
  ...KS_COUNTIES_STATE_TEST_CASES,
  ...KS_SPECIAL_DISTRICTS_STATE_TEST_CASES,
  ...KS_COURTS_STATE_TEST_CASES,
  ...KS_PARTY_STATE_TEST_CASES,
];
