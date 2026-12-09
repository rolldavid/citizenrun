// Every South Carolina fixture, by office family in the family order (statewide, counties,
// municipal, schools, special districts, courts, party; D-950). The state test runs them all through
// the composed module with the state's own holidays (S.C. Code § 53-5-10), the courts family's 2018
// petition case among them.
import type { RulesFixture } from '../../types.ts';
import { SC_COUNTIES_FIXTURES, SC_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { SC_COURTS_FIXTURES, SC_COURTS_STATE_TEST_CASES } from './courts/index.ts';
import { SC_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { SC_PARTY_FIXTURES } from './party/index.ts';
import { SC_SCHOOLS_FIXTURES } from './schools/index.ts';
import { SC_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { SC_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  SC_COUNTIES_FIXTURES,
  SC_COUNTIES_STATE_TEST_CASES,
  SC_COURTS_FIXTURES,
  SC_COURTS_STATE_TEST_CASES,
  SC_MUNICIPAL_FIXTURES,
  SC_PARTY_FIXTURES,
  SC_SCHOOLS_FIXTURES,
  SC_SPECIAL_DISTRICTS_FIXTURES,
  SC_STATEWIDE_FIXTURES,
};

/** Every published fixture of every family, in the family order. */
export const SC_FIXTURES: readonly RulesFixture[] = [
  ...SC_STATEWIDE_FIXTURES,
  ...SC_COUNTIES_FIXTURES,
  ...SC_MUNICIPAL_FIXTURES,
  ...SC_SCHOOLS_FIXTURES,
  ...SC_SPECIAL_DISTRICTS_FIXTURES,
  ...SC_COURTS_FIXTURES,
  ...SC_PARTY_FIXTURES,
];
