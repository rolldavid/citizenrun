// Every Wisconsin fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (Wis. Stat. 995.20; 990.001(4)).
import type { RulesFixture } from '../../types.ts';
import { WI_COUNTIES_FIXTURES, WI_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { WI_COURTS_FIXTURES } from './courts/index.ts';
import { WI_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { WI_PARTY_FIXTURES } from './party/index.ts';
import { WI_SCHOOLS_FIXTURES } from './schools/index.ts';
import {
  WI_SPECIAL_DISTRICTS_FIXTURES,
  WI_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from './special-districts/index.ts';
import { WI_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  WI_COUNTIES_FIXTURES,
  WI_COUNTIES_STATE_TEST_CASES,
  WI_COURTS_FIXTURES,
  WI_MUNICIPAL_FIXTURES,
  WI_PARTY_FIXTURES,
  WI_SCHOOLS_FIXTURES,
  WI_SPECIAL_DISTRICTS_FIXTURES,
  WI_SPECIAL_DISTRICTS_STATE_TEST_CASES,
  WI_STATEWIDE_FIXTURES,
};

/** Every published fixture of every family, in the family order. */
export const WI_FIXTURES: readonly RulesFixture[] = [
  ...WI_STATEWIDE_FIXTURES,
  ...WI_COUNTIES_FIXTURES,
  ...WI_MUNICIPAL_FIXTURES,
  ...WI_SCHOOLS_FIXTURES,
  ...WI_SPECIAL_DISTRICTS_FIXTURES,
  ...WI_COURTS_FIXTURES,
  ...WI_PARTY_FIXTURES,
];
