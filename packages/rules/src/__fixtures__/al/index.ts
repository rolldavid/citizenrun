// Every Alabama fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (Ala. Code § 1-3-8).
import type { RulesFixture } from '../../types.ts';
import { AL_COUNTIES_FIXTURES, AL_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { AL_COURTS_FIXTURES } from './courts/index.ts';
import { AL_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { AL_PARTY_FIXTURES } from './party/index.ts';
import {
  AL_SCHOOLS_DECLARED_RULES,
  AL_SCHOOLS_FIXTURES,
  AL_SCHOOLS_STATE_TEST_CASES,
} from './schools/index.ts';
import {
  AL_SPECIAL_DISTRICTS_FIXTURES,
  AL_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from './special-districts/index.ts';
import { AL_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  AL_COUNTIES_FIXTURES,
  AL_COUNTIES_STATE_TEST_CASES,
  AL_COURTS_FIXTURES,
  AL_MUNICIPAL_FIXTURES,
  AL_PARTY_FIXTURES,
  AL_SCHOOLS_DECLARED_RULES,
  AL_SCHOOLS_FIXTURES,
  AL_SCHOOLS_STATE_TEST_CASES,
  AL_SPECIAL_DISTRICTS_FIXTURES,
  AL_SPECIAL_DISTRICTS_STATE_TEST_CASES,
  AL_STATEWIDE_FIXTURES,
};

/**
 * Every published fixture of every family, in the family order. The municipal family's 2016 and
 * 2020 calendars and the party family's 2018 calendar are among them: the state's holidays reach
 * back to the years their roll walks read.
 */
export const AL_FIXTURES: readonly RulesFixture[] = [
  ...AL_STATEWIDE_FIXTURES,
  ...AL_COUNTIES_FIXTURES,
  ...AL_MUNICIPAL_FIXTURES,
  ...AL_SCHOOLS_FIXTURES,
  ...AL_SPECIAL_DISTRICTS_FIXTURES,
  ...AL_COURTS_FIXTURES,
  ...AL_PARTY_FIXTURES,
];
