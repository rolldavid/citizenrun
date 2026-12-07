// Every West Virginia fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them through the composed
// module with the state's own holidays.
import type { RulesFixture } from '../../types.ts';
import {
  WV_COUNTIES_FIXTURES,
  WV_COUNTIES_STATE_TEST_CASES,
  WV_COUNTIES_STATUTE_CASES,
} from './counties/index.ts';
import { WV_COURTS_FIXTURES, WV_COURTS_STATE_TEST_CASES } from './courts/index.ts';
import { WV_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { WV_PARTY_FIXTURES } from './party/index.ts';
import { WV_SCHOOLS_FIXTURES } from './schools/index.ts';
import { WV_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { WV_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  WV_COUNTIES_FIXTURES,
  WV_COUNTIES_STATE_TEST_CASES,
  WV_COUNTIES_STATUTE_CASES,
  WV_COURTS_FIXTURES,
  WV_COURTS_STATE_TEST_CASES,
  WV_MUNICIPAL_FIXTURES,
  WV_PARTY_FIXTURES,
  WV_SCHOOLS_FIXTURES,
  WV_SPECIAL_DISTRICTS_FIXTURES,
  WV_STATEWIDE_FIXTURES,
};

/**
 * Every fixture of every family but the party family's, published and statute, in the family order.
 * The party family's 2014 cases need the holidays of 2013, before the state's list begins (2019), so
 * the state test runs them on their own calendar (D-967: the list is not carried back for one rule).
 */
export const WV_FIXTURES: readonly RulesFixture[] = [
  ...WV_STATEWIDE_FIXTURES,
  ...WV_COUNTIES_FIXTURES,
  ...WV_COUNTIES_STATUTE_CASES,
  ...WV_MUNICIPAL_FIXTURES,
  ...WV_SCHOOLS_FIXTURES,
  ...WV_SPECIAL_DISTRICTS_FIXTURES,
  ...WV_COURTS_FIXTURES,
];
