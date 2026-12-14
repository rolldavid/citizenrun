// Every Oregon fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (ORS 187.010).
import type { RulesFixture } from '../../types.ts';
import { OR_COUNTIES_FIXTURES, OR_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { OR_COURTS_FIXTURES } from './courts/index.ts';
import { OR_MUNICIPAL_EARLIER_FIXTURES, OR_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { OR_PARTY_FIXTURES } from './party/index.ts';
import { OR_SCHOOLS_DECLARED_RULES, OR_SCHOOLS_FIXTURES } from './schools/index.ts';
import { OR_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { OR_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  OR_COUNTIES_FIXTURES,
  OR_COUNTIES_STATE_TEST_CASES,
  OR_COURTS_FIXTURES,
  OR_MUNICIPAL_EARLIER_FIXTURES,
  OR_MUNICIPAL_FIXTURES,
  OR_PARTY_FIXTURES,
  OR_SCHOOLS_DECLARED_RULES,
  OR_SCHOOLS_FIXTURES,
  OR_SPECIAL_DISTRICTS_FIXTURES,
  OR_STATEWIDE_FIXTURES,
};

/**
 * Every published fixture of every family, in the family order. The municipal family's 2020
 * calendar is among them: the state's holidays (served from 2016) cover the years its roll walk
 * reads.
 */
export const OR_FIXTURES: readonly RulesFixture[] = [
  ...OR_STATEWIDE_FIXTURES,
  ...OR_COUNTIES_FIXTURES,
  ...OR_MUNICIPAL_EARLIER_FIXTURES,
  ...OR_MUNICIPAL_FIXTURES,
  ...OR_SCHOOLS_FIXTURES,
  ...OR_SPECIAL_DISTRICTS_FIXTURES,
  ...OR_COURTS_FIXTURES,
  ...OR_PARTY_FIXTURES,
];
