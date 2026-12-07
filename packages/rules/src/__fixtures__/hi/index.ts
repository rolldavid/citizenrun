// Every Hawaii fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays. No family left a case to the state test: no
// published date moved over a Hawaii holiday the federal list lacks.
import type { RulesFixture } from '../../types.ts';
import { HI_COUNTIES_FIXTURES, HI_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { HI_COURTS_FIXTURES } from './courts/index.ts';
import { HI_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { HI_PARTY_FIXTURES } from './party/index.ts';
import { HI_SCHOOLS_FIXTURES, HI_SCHOOLS_STATE_TEST_CASES } from './schools/index.ts';
import {
  HI_SPECIAL_DISTRICTS_FIXTURES,
  HI_SPECIAL_DISTRICTS_STATE_FIXTURES,
} from './special-districts/index.ts';
import { HI_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  HI_COUNTIES_FIXTURES,
  HI_COUNTIES_STATE_TEST_CASES,
  HI_COURTS_FIXTURES,
  HI_MUNICIPAL_FIXTURES,
  HI_PARTY_FIXTURES,
  HI_SCHOOLS_FIXTURES,
  HI_SCHOOLS_STATE_TEST_CASES,
  HI_SPECIAL_DISTRICTS_FIXTURES,
  HI_SPECIAL_DISTRICTS_STATE_FIXTURES,
  HI_STATEWIDE_FIXTURES,
};

/** Every fixture of every family. */
export const HI_FIXTURES: readonly RulesFixture[] = [
  ...HI_STATEWIDE_FIXTURES,
  ...HI_COUNTIES_FIXTURES,
  ...HI_MUNICIPAL_FIXTURES,
  ...HI_SCHOOLS_FIXTURES,
  ...HI_SPECIAL_DISTRICTS_FIXTURES,
  ...HI_SPECIAL_DISTRICTS_STATE_FIXTURES,
  ...HI_COURTS_FIXTURES,
  ...HI_PARTY_FIXTURES,
];
