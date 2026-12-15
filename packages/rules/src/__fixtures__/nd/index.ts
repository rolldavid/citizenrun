// Every North Dakota fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (N.D.C.C. 1-03-01 to 1-03-02.1).
import type { RulesFixture } from '../../types.ts';
import { ND_COUNTIES_FIXTURES, ND_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { ND_COURTS_FIXTURES, ND_COURTS_STATE_TEST_CASES } from './courts/index.ts';
import { ND_MUNICIPAL_FIXTURES, ND_MUNICIPAL_STATE_TEST_CASES } from './municipal/index.ts';
import { ND_PARTY_FIXTURES } from './party/index.ts';
import {
  ND_SCHOOLS_DECLARED_RULES,
  ND_SCHOOLS_FIXTURES,
  ND_SCHOOLS_STATE_TEST_CASES,
} from './schools/index.ts';
import {
  ND_SPECIAL_DISTRICTS_DECLARED_RULES,
  ND_SPECIAL_DISTRICTS_FIXTURES,
  ND_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from './special-districts/index.ts';
import { ND_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  ND_COUNTIES_FIXTURES,
  ND_COUNTIES_STATE_TEST_CASES,
  ND_COURTS_FIXTURES,
  ND_COURTS_STATE_TEST_CASES,
  ND_MUNICIPAL_FIXTURES,
  ND_MUNICIPAL_STATE_TEST_CASES,
  ND_PARTY_FIXTURES,
  ND_SCHOOLS_DECLARED_RULES,
  ND_SCHOOLS_FIXTURES,
  ND_SCHOOLS_STATE_TEST_CASES,
  ND_SPECIAL_DISTRICTS_DECLARED_RULES,
  ND_SPECIAL_DISTRICTS_FIXTURES,
  ND_SPECIAL_DISTRICTS_STATE_TEST_CASES,
  ND_STATEWIDE_FIXTURES,
};

/**
 * Every fixture of every family, in the family order: the published calendars and the statute cases
 * the schools and special-districts families add to their sparse years (D-967, D-969). The party
 * family has none: its offices are chosen at the parties' own caucuses.
 */
export const ND_FIXTURES: readonly RulesFixture[] = [
  ...ND_STATEWIDE_FIXTURES,
  ...ND_COUNTIES_FIXTURES,
  ...ND_MUNICIPAL_FIXTURES,
  ...ND_SCHOOLS_FIXTURES,
  ...ND_SPECIAL_DISTRICTS_FIXTURES,
  ...ND_COURTS_FIXTURES,
  ...ND_PARTY_FIXTURES,
];

/** Every case the families left for the state test: none. */
export const ND_STATE_TEST_CASES: readonly string[] = [
  ...ND_COUNTIES_STATE_TEST_CASES,
  ...ND_MUNICIPAL_STATE_TEST_CASES,
  ...ND_SCHOOLS_STATE_TEST_CASES,
  ...ND_SPECIAL_DISTRICTS_STATE_TEST_CASES,
  ...ND_COURTS_STATE_TEST_CASES,
];
