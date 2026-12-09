// Every Arizona fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (A.R.S. 1-301). No family left a case that moves
// only over an Arizona holiday the federal list lacks.
import type { RulesFixture } from '../../types.ts';
import { AZ_COUNTIES_DECLARED_RULES } from './counties/declarations.ts';
import { AZ_COUNTIES_FIXTURES, AZ_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { AZ_COURTS_FIXTURES } from './courts/index.ts';
import { AZ_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { AZ_PARTY_FIXTURES } from './party/index.ts';
import { AZ_SCHOOLS_DECLARED_RULES, AZ_SCHOOLS_FIXTURES } from './schools/index.ts';
import { AZ_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { AZ_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  AZ_COUNTIES_DECLARED_RULES,
  AZ_COUNTIES_FIXTURES,
  AZ_COUNTIES_STATE_TEST_CASES,
  AZ_COURTS_FIXTURES,
  AZ_MUNICIPAL_FIXTURES,
  AZ_PARTY_FIXTURES,
  AZ_SCHOOLS_DECLARED_RULES,
  AZ_SCHOOLS_FIXTURES,
  AZ_SPECIAL_DISTRICTS_FIXTURES,
  AZ_STATEWIDE_FIXTURES,
};

/** Every published fixture of every family, in the family order. */
export const AZ_FIXTURES: readonly RulesFixture[] = [
  ...AZ_STATEWIDE_FIXTURES,
  ...AZ_COUNTIES_FIXTURES,
  ...AZ_MUNICIPAL_FIXTURES,
  ...AZ_SCHOOLS_FIXTURES,
  ...AZ_SPECIAL_DISTRICTS_FIXTURES,
  ...AZ_COURTS_FIXTURES,
  ...AZ_PARTY_FIXTURES,
];
