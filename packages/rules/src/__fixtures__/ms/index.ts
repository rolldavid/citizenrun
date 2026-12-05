// Every Mississippi fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them through the composed
// module with the state's own holidays.
import type { RulesFixture } from '../../types.ts';
import {
  MS_COUNTIES_DECLARED_RULES,
  MS_COUNTIES_FIXTURES,
  MS_COUNTIES_STATE_TEST_CASES,
  MS_COUNTIES_STATUTE_CASES,
} from './counties/index.ts';
import { MS_COURTS_FIXTURES } from './courts/index.ts';
import { MS_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { MS_PARTY_FIXTURES } from './party/index.ts';
import { MS_SCHOOLS_FIXTURES } from './schools/index.ts';
import {
  MS_SPECIAL_DISTRICTS_DECLARED_RULES,
  MS_SPECIAL_DISTRICTS_FIXTURES,
  MS_SPECIAL_DISTRICTS_PUBLISHED_FIXTURES,
  MS_SPECIAL_DISTRICTS_STATE_FIXTURES,
  MS_SPECIAL_DISTRICTS_STATUTE_FIXTURES,
} from './special-districts/index.ts';
import { MS_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  MS_COUNTIES_DECLARED_RULES,
  MS_COUNTIES_FIXTURES,
  MS_COUNTIES_STATE_TEST_CASES,
  MS_COUNTIES_STATUTE_CASES,
  MS_COURTS_FIXTURES,
  MS_MUNICIPAL_FIXTURES,
  MS_PARTY_FIXTURES,
  MS_SCHOOLS_FIXTURES,
  MS_SPECIAL_DISTRICTS_DECLARED_RULES,
  MS_SPECIAL_DISTRICTS_FIXTURES,
  MS_SPECIAL_DISTRICTS_PUBLISHED_FIXTURES,
  MS_SPECIAL_DISTRICTS_STATE_FIXTURES,
  MS_SPECIAL_DISTRICTS_STATUTE_FIXTURES,
  MS_STATEWIDE_FIXTURES,
};

/** Every fixture the families took from a published calendar, in the family order. */
export const MS_PUBLISHED_FIXTURES: readonly RulesFixture[] = [
  ...MS_STATEWIDE_FIXTURES,
  ...MS_COUNTIES_FIXTURES,
  ...MS_MUNICIPAL_FIXTURES,
  ...MS_SCHOOLS_FIXTURES,
  ...MS_SPECIAL_DISTRICTS_PUBLISHED_FIXTURES,
  ...MS_COURTS_FIXTURES,
  ...MS_PARTY_FIXTURES,
];

/**
 * The statute cases (D-967, D-969): each case is marked `statute_case: true` and worked by hand from
 * its section for a year no calendar has published yet.
 */
export const MS_STATUTE_FIXTURES: readonly RulesFixture[] = [
  ...MS_COUNTIES_STATUTE_CASES,
  ...MS_SPECIAL_DISTRICTS_STATUTE_FIXTURES,
];

/** Every fixture of every family, published and statute, in the family order. */
export const MS_FIXTURES: readonly RulesFixture[] = [
  ...MS_STATEWIDE_FIXTURES,
  ...MS_COUNTIES_FIXTURES,
  ...MS_COUNTIES_STATUTE_CASES,
  ...MS_MUNICIPAL_FIXTURES,
  ...MS_SCHOOLS_FIXTURES,
  ...MS_SPECIAL_DISTRICTS_FIXTURES,
  ...MS_COURTS_FIXTURES,
  ...MS_PARTY_FIXTURES,
];
