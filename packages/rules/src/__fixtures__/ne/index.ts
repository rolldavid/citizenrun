// Every Nebraska fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays, the cases the family tests leave out included.
import type { RulesFixture } from '../../types.ts';
import { NE_COUNTIES_FIXTURES, NE_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { NE_COURTS_FIXTURES } from './courts/index.ts';
import { NE_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { NE_PARTY_FIXTURES } from './party/index.ts';
import { NE_SCHOOLS_FIXTURES, NE_SCHOOLS_STATE_TEST_CASES } from './schools/index.ts';
import {
  NE_SPECIAL_DISTRICTS_FIXTURES,
  NE_SPECIAL_DISTRICTS_STATE_FIXTURES,
} from './special-districts/index.ts';
import { NE_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  NE_COUNTIES_FIXTURES,
  NE_COUNTIES_STATE_TEST_CASES,
  NE_COURTS_FIXTURES,
  NE_MUNICIPAL_FIXTURES,
  NE_PARTY_FIXTURES,
  NE_SCHOOLS_FIXTURES,
  NE_SCHOOLS_STATE_TEST_CASES,
  NE_SPECIAL_DISTRICTS_FIXTURES,
  NE_SPECIAL_DISTRICTS_STATE_FIXTURES,
  NE_STATEWIDE_FIXTURES,
};

/** Every fixture of every family, the special-district fixture the family test leaves out included. */
export const NE_FIXTURES: readonly RulesFixture[] = [
  ...NE_STATEWIDE_FIXTURES,
  ...NE_COUNTIES_FIXTURES,
  ...NE_MUNICIPAL_FIXTURES,
  ...NE_SCHOOLS_FIXTURES,
  ...NE_SPECIAL_DISTRICTS_FIXTURES,
  ...NE_SPECIAL_DISTRICTS_STATE_FIXTURES,
  ...NE_COURTS_FIXTURES,
  ...NE_PARTY_FIXTURES,
];

/** The case ids whose published date moved over a Nebraska holiday the federal list lacks. */
export const NE_STATE_TEST_CASES: readonly string[] = [
  ...NE_COUNTIES_STATE_TEST_CASES,
  ...NE_SCHOOLS_STATE_TEST_CASES,
  ...NE_SPECIAL_DISTRICTS_STATE_FIXTURES.flatMap((fixture) => fixture.cases.map((c) => c.id)),
];
