// Every Tennessee fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them through the composed
// module with the state's own holidays.
import type { RulesFixture } from '../../types.ts';
import { TN_COUNTIES_FIXTURES, TN_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { TN_COURTS_FIXTURES } from './courts/index.ts';
import { TN_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { TN_PARTY_FIXTURES } from './party/index.ts';
import { TN_SCHOOLS_FIXTURES } from './schools/index.ts';
import {
  TN_SPECIAL_DISTRICTS_FIXTURES,
  TN_SPECIAL_DISTRICTS_STATE_FIXTURES,
} from './special-districts/index.ts';
import { TN_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  TN_COUNTIES_FIXTURES,
  TN_COUNTIES_STATE_TEST_CASES,
  TN_COURTS_FIXTURES,
  TN_MUNICIPAL_FIXTURES,
  TN_PARTY_FIXTURES,
  TN_SCHOOLS_FIXTURES,
  TN_SPECIAL_DISTRICTS_FIXTURES,
  TN_SPECIAL_DISTRICTS_STATE_FIXTURES,
  TN_STATEWIDE_FIXTURES,
};

/**
 * Every fixture of every family whose years Tennessee's holiday list reaches (it starts in 2021).
 * The party family's 2018 committee fixture is not among them: its never-roll proof walks from 2017,
 * so the state test runs the party fixtures on a calendar that is Tennessee's list from 2021.
 */
export const TN_FIXTURES: readonly RulesFixture[] = [
  ...TN_STATEWIDE_FIXTURES,
  ...TN_COUNTIES_FIXTURES,
  ...TN_MUNICIPAL_FIXTURES,
  ...TN_SCHOOLS_FIXTURES,
  ...TN_SPECIAL_DISTRICTS_FIXTURES,
  ...TN_SPECIAL_DISTRICTS_STATE_FIXTURES,
  ...TN_COURTS_FIXTURES,
];
