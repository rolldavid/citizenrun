// Every Oklahoma fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (25 O.S. § 82.1(A)).
import type { RulesFixture } from '../../types.ts';
import { OK_COUNTIES_FIXTURES, OK_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import {
  OK_COURTS_FIXTURES,
  OK_COURTS_STATE_TEST_CASES,
  OK_COURTS_STATUTE_CASES,
} from './courts/index.ts';
import { OK_MUNICIPAL_EARLIER_FIXTURES, OK_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { OK_PARTY_FIXTURES } from './party/index.ts';
import { OK_SCHOOLS_DECLARED_RULES, OK_SCHOOLS_FIXTURES } from './schools/index.ts';
import {
  OK_SPECIAL_DISTRICTS_DECLARED_RULES,
  OK_SPECIAL_DISTRICTS_FIXTURES,
  OK_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from './special-districts/index.ts';
import { OK_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  OK_COUNTIES_FIXTURES,
  OK_COUNTIES_STATE_TEST_CASES,
  OK_COURTS_FIXTURES,
  OK_COURTS_STATE_TEST_CASES,
  OK_COURTS_STATUTE_CASES,
  OK_MUNICIPAL_EARLIER_FIXTURES,
  OK_MUNICIPAL_FIXTURES,
  OK_PARTY_FIXTURES,
  OK_SCHOOLS_DECLARED_RULES,
  OK_SCHOOLS_FIXTURES,
  OK_SPECIAL_DISTRICTS_DECLARED_RULES,
  OK_SPECIAL_DISTRICTS_FIXTURES,
  OK_SPECIAL_DISTRICTS_STATE_TEST_CASES,
  OK_STATEWIDE_FIXTURES,
};

/**
 * Every fixture of every family, in the family order: the published calendars, the municipal
 * family's 2021 packet (its roll walk reads the state's 2020 holidays), and the statute cases the
 * courts family adds to its sparse years (D-967, D-969). The schools and special-district families'
 * statute cases are in their own lists.
 */
export const OK_FIXTURES: readonly RulesFixture[] = [
  ...OK_STATEWIDE_FIXTURES,
  ...OK_COUNTIES_FIXTURES,
  ...OK_MUNICIPAL_EARLIER_FIXTURES,
  ...OK_MUNICIPAL_FIXTURES,
  ...OK_SCHOOLS_FIXTURES,
  ...OK_SPECIAL_DISTRICTS_FIXTURES,
  ...OK_COURTS_FIXTURES,
  ...OK_COURTS_STATUTE_CASES,
  ...OK_PARTY_FIXTURES,
];
