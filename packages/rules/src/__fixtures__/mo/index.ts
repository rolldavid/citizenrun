// Every Missouri fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays. The statewide family's 2022 write-in statute case
// (D-967, D-969) is kept apart, as the family keeps it.
import type { RulesFixture } from '../../types.ts';
import { MO_COUNTIES_FIXTURES, MO_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { MO_COURTS_FIXTURES } from './courts/index.ts';
import { MO_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { MO_PARTY_FIXTURES, MO_PARTY_STATE_TEST_CASES } from './party/index.ts';
import { MO_SCHOOLS_FIXTURES } from './schools/index.ts';
import { MO_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { MO_STATEWIDE_FIXTURES, MO_STATEWIDE_STATUTE_CASES } from './statewide/index.ts';

export {
  MO_COUNTIES_FIXTURES,
  MO_COUNTIES_STATE_TEST_CASES,
  MO_COURTS_FIXTURES,
  MO_MUNICIPAL_FIXTURES,
  MO_PARTY_FIXTURES,
  MO_PARTY_STATE_TEST_CASES,
  MO_SCHOOLS_FIXTURES,
  MO_SPECIAL_DISTRICTS_FIXTURES,
  MO_STATEWIDE_FIXTURES,
  MO_STATEWIDE_STATUTE_CASES,
};

/** Every published fixture of every family, in the family order. */
export const MO_FIXTURES: readonly RulesFixture[] = [
  ...MO_STATEWIDE_FIXTURES,
  ...MO_COUNTIES_FIXTURES,
  ...MO_MUNICIPAL_FIXTURES,
  ...MO_SCHOOLS_FIXTURES,
  ...MO_SPECIAL_DISTRICTS_FIXTURES,
  ...MO_COURTS_FIXTURES,
  ...MO_PARTY_FIXTURES,
];

/** The published fixtures and the statewide family's statute case, as the state suite reads them. */
export const MO_SUITE_FIXTURES: readonly RulesFixture[] = [
  ...MO_FIXTURES,
  ...MO_STATEWIDE_STATUTE_CASES,
];
