// Every Idaho fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays. The schools family's 2030 and 2034 statute cases
// (D-969) are among its fixtures, as the family keeps them.
import type { RulesFixture } from '../../types.ts';
import { ID_COUNTIES_FIXTURES, ID_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { ID_COURTS_FIXTURES } from './courts/index.ts';
import { ID_MUNICIPAL_EARLIER_FIXTURES, ID_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { ID_PARTY_FIXTURES } from './party/index.ts';
import { ID_SCHOOLS_DECLARED_RULES, ID_SCHOOLS_FIXTURES } from './schools/index.ts';
import { ID_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { ID_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  ID_COUNTIES_FIXTURES,
  ID_COUNTIES_STATE_TEST_CASES,
  ID_COURTS_FIXTURES,
  ID_MUNICIPAL_EARLIER_FIXTURES,
  ID_MUNICIPAL_FIXTURES,
  ID_PARTY_FIXTURES,
  ID_SCHOOLS_DECLARED_RULES,
  ID_SCHOOLS_FIXTURES,
  ID_SPECIAL_DISTRICTS_FIXTURES,
  ID_STATEWIDE_FIXTURES,
};

/**
 * Every published fixture of every family, in the family order. The municipal family's 2019 and
 * 2021 calendars are among them: the state's holidays serve the years their roll walks read.
 */
export const ID_FIXTURES: readonly RulesFixture[] = [
  ...ID_STATEWIDE_FIXTURES,
  ...ID_COUNTIES_FIXTURES,
  ...ID_MUNICIPAL_EARLIER_FIXTURES,
  ...ID_MUNICIPAL_FIXTURES,
  ...ID_SCHOOLS_FIXTURES,
  ...ID_SPECIAL_DISTRICTS_FIXTURES,
  ...ID_COURTS_FIXTURES,
  ...ID_PARTY_FIXTURES,
];
