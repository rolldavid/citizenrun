// Every Michigan fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (MCL 435.101 and 435.102).
import type { RulesFixture } from '../../types.ts';
import { MI_COUNTIES_FIXTURES } from './counties/index.ts';
import {
  MI_COURTS_2020_FIXTURES,
  MI_COURTS_FIXTURES,
  MI_COURTS_STATUTE_CASES,
} from './courts/index.ts';
import { MI_MUNICIPAL_FIXTURES, MI_MUNICIPAL_STATUTE_CASES } from './municipal/index.ts';
import { MI_PARTY_FIXTURES, MI_PARTY_STATE_TEST_CASES } from './party/index.ts';
import { MI_SCHOOLS_FIXTURES } from './schools/index.ts';
import {
  MI_SPECIAL_DISTRICTS_DECLARED_RULES,
  MI_SPECIAL_DISTRICTS_FIXTURES,
  MI_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from './special-districts/index.ts';
import { MI_STATEWIDE_FIXTURES, MI_STATEWIDE_STATUTE_CASES } from './statewide/index.ts';

export {
  MI_COUNTIES_FIXTURES,
  MI_COURTS_2020_FIXTURES,
  MI_COURTS_FIXTURES,
  MI_COURTS_STATUTE_CASES,
  MI_MUNICIPAL_FIXTURES,
  MI_MUNICIPAL_STATUTE_CASES,
  MI_PARTY_FIXTURES,
  MI_PARTY_STATE_TEST_CASES,
  MI_SCHOOLS_FIXTURES,
  MI_SPECIAL_DISTRICTS_DECLARED_RULES,
  MI_SPECIAL_DISTRICTS_FIXTURES,
  MI_SPECIAL_DISTRICTS_STATE_TEST_CASES,
  MI_STATEWIDE_FIXTURES,
  MI_STATEWIDE_STATUTE_CASES,
};

/**
 * Every fixture of every family, in the family order: the published calendars, the statute cases
 * the statewide, municipal and courts families add to their sparse years (D-967, D-969), and the
 * courts family's 2020 calendar, whose roll walk reads the state's 2019 and 2020 holidays.
 */
export const MI_FIXTURES: readonly RulesFixture[] = [
  ...MI_STATEWIDE_FIXTURES,
  ...MI_STATEWIDE_STATUTE_CASES,
  ...MI_COUNTIES_FIXTURES,
  ...MI_MUNICIPAL_FIXTURES,
  ...MI_MUNICIPAL_STATUTE_CASES,
  ...MI_SCHOOLS_FIXTURES,
  ...MI_SPECIAL_DISTRICTS_FIXTURES,
  ...MI_COURTS_2020_FIXTURES,
  ...MI_COURTS_FIXTURES,
  ...MI_COURTS_STATUTE_CASES,
  ...MI_PARTY_FIXTURES,
];
