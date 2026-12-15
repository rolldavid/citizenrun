// Every Arkansas fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (Ark. Code §§ 1-5-101 to 104, § 7-1-108).
import type { RulesFixture } from '../../types.ts';
import { AR_COUNTIES_FIXTURES, AR_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { AR_COURTS_FIXTURES, AR_COURTS_STATE_TEST_CASES } from './courts/index.ts';
import { AR_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { AR_PARTY_FIXTURES } from './party/index.ts';
import { AR_SCHOOLS_FIXTURES } from './schools/index.ts';
import {
  AR_SPECIAL_DISTRICTS_FIXTURES,
  AR_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from './special-districts/index.ts';
import { AR_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  AR_COUNTIES_FIXTURES,
  AR_COUNTIES_STATE_TEST_CASES,
  AR_COURTS_FIXTURES,
  AR_COURTS_STATE_TEST_CASES,
  AR_MUNICIPAL_FIXTURES,
  AR_PARTY_FIXTURES,
  AR_SCHOOLS_FIXTURES,
  AR_SPECIAL_DISTRICTS_FIXTURES,
  AR_SPECIAL_DISTRICTS_STATE_TEST_CASES,
  AR_STATEWIDE_FIXTURES,
};

/** Every published fixture of every family, in the family order. */
export const AR_FIXTURES: readonly RulesFixture[] = [
  ...AR_STATEWIDE_FIXTURES,
  ...AR_COUNTIES_FIXTURES,
  ...AR_MUNICIPAL_FIXTURES,
  ...AR_SCHOOLS_FIXTURES,
  ...AR_SPECIAL_DISTRICTS_FIXTURES,
  ...AR_COURTS_FIXTURES,
  ...AR_PARTY_FIXTURES,
];
