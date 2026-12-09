// Every Iowa fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays: the municipal family's 2021 calendar and the
// schools family's 2021 case, whose roll walks read the 2020 list the federal holidays do not
// give, run here only, and the courts family's statute cases (D-967, D-969) join the suite as the
// family test runs them.
import type { RulesFixture } from '../../types.ts';
import { IA_COUNTIES_FIXTURES, IA_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import {
  IA_COURTS_DECLARED_RULES,
  IA_COURTS_FIXTURES,
  IA_COURTS_STATUTE_CASES,
} from './courts/index.ts';
import { IA_MUNICIPAL_EARLIER_FIXTURES, IA_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { IA_PARTY_FIXTURES } from './party/index.ts';
import { IA_SCHOOLS_FIXTURES, IA_SCHOOLS_STATE_TEST_CASES } from './schools/index.ts';
import { IA_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { IA_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  IA_COUNTIES_FIXTURES,
  IA_COUNTIES_STATE_TEST_CASES,
  IA_COURTS_DECLARED_RULES,
  IA_COURTS_FIXTURES,
  IA_COURTS_STATUTE_CASES,
  IA_MUNICIPAL_EARLIER_FIXTURES,
  IA_MUNICIPAL_FIXTURES,
  IA_PARTY_FIXTURES,
  IA_SCHOOLS_FIXTURES,
  IA_SCHOOLS_STATE_TEST_CASES,
  IA_SPECIAL_DISTRICTS_FIXTURES,
  IA_STATEWIDE_FIXTURES,
};

/** Every published fixture of every family, in the family order. */
export const IA_FIXTURES: readonly RulesFixture[] = [
  ...IA_STATEWIDE_FIXTURES,
  ...IA_COUNTIES_FIXTURES,
  ...IA_MUNICIPAL_EARLIER_FIXTURES,
  ...IA_MUNICIPAL_FIXTURES,
  ...IA_SCHOOLS_FIXTURES,
  ...IA_SPECIAL_DISTRICTS_FIXTURES,
  ...IA_COURTS_FIXTURES,
  ...IA_PARTY_FIXTURES,
];

/** The published fixtures and the courts family's statute cases, as the state suite reads them. */
export const IA_SUITE_FIXTURES: readonly RulesFixture[] = [
  ...IA_FIXTURES,
  ...IA_COURTS_STATUTE_CASES,
];
