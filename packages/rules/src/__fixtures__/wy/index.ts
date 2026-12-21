// Every Wyoming fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (W.S. 8-4-101).
import type { RulesFixture } from '../../types.ts';
import { WY_COUNTIES_FIXTURES, WY_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { WY_COURTS_DECLARED_RULES, WY_COURTS_FIXTURES } from './courts/index.ts';
import { WY_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { WY_PARTY_FIXTURES, WY_PARTY_STATE_TEST_CASES } from './party/index.ts';
import {
  WY_SCHOOLS_DECLARED_RULES,
  WY_SCHOOLS_FIXTURES,
  WY_SCHOOLS_STATE_TEST_CASES,
} from './schools/index.ts';
import { WY_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { WY_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  WY_COUNTIES_FIXTURES,
  WY_COURTS_DECLARED_RULES,
  WY_COURTS_FIXTURES,
  WY_MUNICIPAL_FIXTURES,
  WY_PARTY_FIXTURES,
  WY_SCHOOLS_DECLARED_RULES,
  WY_SCHOOLS_FIXTURES,
  WY_SPECIAL_DISTRICTS_FIXTURES,
  WY_STATEWIDE_FIXTURES,
};

/** Every fixture of every family, in the family order. */
export const WY_FIXTURES: readonly RulesFixture[] = [
  ...WY_STATEWIDE_FIXTURES,
  ...WY_COUNTIES_FIXTURES,
  ...WY_MUNICIPAL_FIXTURES,
  ...WY_SCHOOLS_FIXTURES,
  ...WY_SPECIAL_DISTRICTS_FIXTURES,
  ...WY_COURTS_FIXTURES,
  ...WY_PARTY_FIXTURES,
];

/**
 * Every case the families left for the state test: none. No published date of any family moved
 * over a Wyoming holiday the federal list lacks.
 */
export const WY_STATE_TEST_CASES: readonly string[] = [
  ...WY_COUNTIES_STATE_TEST_CASES,
  ...WY_SCHOOLS_STATE_TEST_CASES,
  ...WY_PARTY_STATE_TEST_CASES,
];
