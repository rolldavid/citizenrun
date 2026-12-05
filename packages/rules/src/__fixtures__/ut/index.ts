// Every Utah fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays, the cases the family tests left to it included.
import type { RulesFixture } from '../../types.ts';
import { UT_COUNTIES_FIXTURES } from './counties/index.ts';
import { UT_COURTS_FIXTURES } from './courts/index.ts';
import { UT_MUNICIPAL_FIXTURES, UT_MUNICIPAL_STATE_TEST_FIXTURES } from './municipal/index.ts';
import { UT_PARTY_FIXTURES } from './party/index.ts';
import { UT_SCHOOLS_FIXTURES, UT_SCHOOLS_STATE_TEST_FIXTURES } from './schools/index.ts';
import { UT_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { UT_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  UT_COUNTIES_FIXTURES,
  UT_COURTS_FIXTURES,
  UT_MUNICIPAL_FIXTURES,
  UT_MUNICIPAL_STATE_TEST_FIXTURES,
  UT_PARTY_FIXTURES,
  UT_SCHOOLS_FIXTURES,
  UT_SCHOOLS_STATE_TEST_FIXTURES,
  UT_SPECIAL_DISTRICTS_FIXTURES,
  UT_STATEWIDE_FIXTURES,
};

/**
 * Every fixture of every family that Utah's holiday list reaches, the State Board's unaffiliated
 * deadlines included (the counties family's left-out cases are in its own fixtures). The 2019
 * municipal notice is not among them: the list starts in 2020 (D-967), and the municipal family's
 * test reproduces that notice with weekends alone.
 */
export const UT_FIXTURES: readonly RulesFixture[] = [
  ...UT_STATEWIDE_FIXTURES,
  ...UT_COUNTIES_FIXTURES,
  ...UT_MUNICIPAL_FIXTURES,
  ...UT_SCHOOLS_FIXTURES,
  ...UT_SCHOOLS_STATE_TEST_FIXTURES,
  ...UT_SPECIAL_DISTRICTS_FIXTURES,
  ...UT_COURTS_FIXTURES,
  ...UT_PARTY_FIXTURES,
];
