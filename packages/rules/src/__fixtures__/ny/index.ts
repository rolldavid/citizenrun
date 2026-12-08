// Every New York fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays.
import type { RulesFixture } from '../../types.ts';
import { NY_COUNTIES_FIXTURES, NY_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { NY_COURTS_FIXTURES } from './courts/index.ts';
import { NY_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { NY_PARTY_FIXTURES } from './party/index.ts';
import { NY_SCHOOLS_FIXTURES } from './schools/index.ts';
import {
  NY_SPECIAL_DISTRICTS_FIXTURES,
  NY_SPECIAL_DISTRICTS_STATE_FIXTURES,
} from './special-districts/index.ts';
import { NY_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  NY_COUNTIES_FIXTURES,
  NY_COUNTIES_STATE_TEST_CASES,
  NY_COURTS_FIXTURES,
  NY_MUNICIPAL_FIXTURES,
  NY_PARTY_FIXTURES,
  NY_SCHOOLS_FIXTURES,
  NY_SPECIAL_DISTRICTS_FIXTURES,
  NY_SPECIAL_DISTRICTS_STATE_FIXTURES,
  NY_STATEWIDE_FIXTURES,
};

/** Every published fixture of every family, in the family order. */
export const NY_FIXTURES: readonly RulesFixture[] = [
  ...NY_STATEWIDE_FIXTURES,
  ...NY_COUNTIES_FIXTURES,
  ...NY_MUNICIPAL_FIXTURES,
  ...NY_SCHOOLS_FIXTURES,
  ...NY_SPECIAL_DISTRICTS_FIXTURES,
  ...NY_SPECIAL_DISTRICTS_STATE_FIXTURES,
  ...NY_COURTS_FIXTURES,
  ...NY_PARTY_FIXTURES,
];
