// Every Kentucky fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (KRS 2.110, 2.190 and 18A.190; KRS 446.030).
import type { RulesFixture } from '../../types.ts';
import { KY_COUNTIES_FIXTURES, KY_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { KY_COURTS_FIXTURES } from './courts/index.ts';
import { KY_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { KY_PARTY_FIXTURES } from './party/index.ts';
import { KY_SCHOOLS_FIXTURES } from './schools/index.ts';
import {
  KY_SPECIAL_DISTRICTS_FIXTURES,
  KY_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from './special-districts/index.ts';
import { KY_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  KY_COUNTIES_FIXTURES,
  KY_COUNTIES_STATE_TEST_CASES,
  KY_COURTS_FIXTURES,
  KY_MUNICIPAL_FIXTURES,
  KY_PARTY_FIXTURES,
  KY_SCHOOLS_FIXTURES,
  KY_SPECIAL_DISTRICTS_FIXTURES,
  KY_SPECIAL_DISTRICTS_STATE_TEST_CASES,
  KY_STATEWIDE_FIXTURES,
};

/** Every published fixture of every family, in the family order. */
export const KY_FIXTURES: readonly RulesFixture[] = [
  ...KY_STATEWIDE_FIXTURES,
  ...KY_COUNTIES_FIXTURES,
  ...KY_MUNICIPAL_FIXTURES,
  ...KY_SCHOOLS_FIXTURES,
  ...KY_SPECIAL_DISTRICTS_FIXTURES,
  ...KY_COURTS_FIXTURES,
  ...KY_PARTY_FIXTURES,
];
