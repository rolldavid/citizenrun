// Every Georgia fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays. No family left a case to the state test: no
// published date of these calendars moved over a Georgia holiday the federal list lacks.
import type { RulesFixture } from '../../types.ts';
import { GA_COUNTIES_FIXTURES, GA_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { GA_COURTS_FIXTURES } from './courts/index.ts';
import { GA_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { GA_PARTY_FIXTURES } from './party/index.ts';
import { GA_SCHOOLS_DECLARED_RULES, GA_SCHOOLS_FIXTURES } from './schools/index.ts';
import {
  GA_SPECIAL_DISTRICTS_FIXTURES,
  GA_SPECIAL_DISTRICTS_STATE_FIXTURES,
} from './special-districts/index.ts';
import { GA_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  GA_COUNTIES_FIXTURES,
  GA_COUNTIES_STATE_TEST_CASES,
  GA_COURTS_FIXTURES,
  GA_MUNICIPAL_FIXTURES,
  GA_PARTY_FIXTURES,
  GA_SCHOOLS_DECLARED_RULES,
  GA_SCHOOLS_FIXTURES,
  GA_SPECIAL_DISTRICTS_FIXTURES,
  GA_SPECIAL_DISTRICTS_STATE_FIXTURES,
  GA_STATEWIDE_FIXTURES,
};

/** Every fixture of every family, in the family order. */
export const GA_FIXTURES: readonly RulesFixture[] = [
  ...GA_STATEWIDE_FIXTURES,
  ...GA_COUNTIES_FIXTURES,
  ...GA_MUNICIPAL_FIXTURES,
  ...GA_SCHOOLS_FIXTURES,
  ...GA_SPECIAL_DISTRICTS_FIXTURES,
  ...GA_SPECIAL_DISTRICTS_STATE_FIXTURES,
  ...GA_COURTS_FIXTURES,
  ...GA_PARTY_FIXTURES,
];
