// Every Maryland fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays, the cases the family tests left to it included.
import type { RulesFixture } from '../../types.ts';
import { MD_COUNTIES_FIXTURES, MD_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { MD_COURTS_FIXTURES, MD_COURTS_STATE_TEST_CASES } from './courts/index.ts';
import { MD_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { MD_PARTY_FIXTURES, MD_PARTY_STATE_TEST_CASES } from './party/index.ts';
import { MD_SCHOOLS_FIXTURES } from './schools/index.ts';
import {
  MD_SPECIAL_DISTRICTS_FIXTURES,
  MD_SPECIAL_DISTRICTS_STATE_FIXTURES,
} from './special-districts/index.ts';
import { MD_STATEWIDE_FIXTURES } from './statewide/index.ts';
import {
  fixture as courts2018,
  STATE_TEST_CASES as courtsCases2018,
} from './courts/2018-gubernatorial.fixtures.ts';
import {
  fixture as courts2020,
  STATE_TEST_CASES as courtsCases2020,
} from './courts/2020-presidential.fixtures.ts';

export {
  MD_COUNTIES_FIXTURES,
  MD_COUNTIES_STATE_TEST_CASES,
  MD_COURTS_FIXTURES,
  MD_COURTS_STATE_TEST_CASES,
  MD_MUNICIPAL_FIXTURES,
  MD_PARTY_FIXTURES,
  MD_PARTY_STATE_TEST_CASES,
  MD_SCHOOLS_FIXTURES,
  MD_SPECIAL_DISTRICTS_FIXTURES,
  MD_SPECIAL_DISTRICTS_STATE_FIXTURES,
  MD_STATEWIDE_FIXTURES,
};

/**
 * The courts family's 2018 and 2020 filing cases, which its family test leaves to the state test
 * (the federal list starts in 2021), each on the calendar it quotes with no contest of its own.
 */
const courtsStateTestFixtures: readonly RulesFixture[] = [
  { ...courts2018, contests: [], cases: courtsCases2018 },
  { ...courts2020, contests: [], cases: courtsCases2020 },
];

/**
 * Every fixture of every family, with the cases the courts family left to the state test: Maryland's
 * holiday list serves 2016 on, so each runs with the state's own holidays.
 */
export const MD_FIXTURES: readonly RulesFixture[] = [
  ...MD_STATEWIDE_FIXTURES,
  ...MD_COUNTIES_FIXTURES,
  ...MD_MUNICIPAL_FIXTURES,
  ...MD_SCHOOLS_FIXTURES,
  ...MD_SPECIAL_DISTRICTS_FIXTURES,
  ...MD_SPECIAL_DISTRICTS_STATE_FIXTURES,
  ...MD_COURTS_FIXTURES,
  ...courtsStateTestFixtures,
  ...MD_PARTY_FIXTURES,
];
