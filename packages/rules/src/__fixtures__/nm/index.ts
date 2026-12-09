// Every New Mexico fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays, the cases the family tests left to it included.
import type { RulesFixture } from '../../types.ts';
import { NM_COUNTIES_FIXTURES, NM_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { NM_COURTS_FIXTURES } from './courts/index.ts';
import { NM_MUNICIPAL_FIXTURES, NM_MUNICIPAL_STATE_TEST_FIXTURES } from './municipal/index.ts';
import { NM_PARTY_FIXTURES } from './party/index.ts';
import { NM_SCHOOLS_FIXTURES } from './schools/index.ts';
import { NM_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { NM_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  NM_COUNTIES_FIXTURES,
  NM_COUNTIES_STATE_TEST_CASES,
  NM_COURTS_FIXTURES,
  NM_MUNICIPAL_FIXTURES,
  NM_MUNICIPAL_STATE_TEST_FIXTURES,
  NM_PARTY_FIXTURES,
  NM_SCHOOLS_FIXTURES,
  NM_SPECIAL_DISTRICTS_FIXTURES,
  NM_STATEWIDE_FIXTURES,
};

/**
 * Every fixture of every family, the 2020 municipal officer election the municipal family left to
 * the state test included: New Mexico's holiday list serves 2019 on, so each runs with the state's
 * own holidays.
 */
export const NM_FIXTURES: readonly RulesFixture[] = [
  ...NM_STATEWIDE_FIXTURES,
  ...NM_COUNTIES_FIXTURES,
  ...NM_MUNICIPAL_STATE_TEST_FIXTURES,
  ...NM_MUNICIPAL_FIXTURES,
  ...NM_SCHOOLS_FIXTURES,
  ...NM_SPECIAL_DISTRICTS_FIXTURES,
  ...NM_COURTS_FIXTURES,
  ...NM_PARTY_FIXTURES,
];
