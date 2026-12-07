// Every Indiana fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays. No family left a case to the state test.
import type { RulesFixture } from '../../types.ts';
import { IN_COUNTIES_FIXTURES } from './counties/index.ts';
import { IN_COURTS_FIXTURES } from './courts/index.ts';
import { IN_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { IN_PARTY_FIXTURES } from './party/index.ts';
import { IN_SCHOOLS_FIXTURES } from './schools/index.ts';
import { IN_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { IN_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  IN_COUNTIES_FIXTURES,
  IN_COURTS_FIXTURES,
  IN_MUNICIPAL_FIXTURES,
  IN_PARTY_FIXTURES,
  IN_SCHOOLS_FIXTURES,
  IN_SPECIAL_DISTRICTS_FIXTURES,
  IN_STATEWIDE_FIXTURES,
};

export const IN_FIXTURES: readonly RulesFixture[] = [
  ...IN_STATEWIDE_FIXTURES,
  ...IN_COUNTIES_FIXTURES,
  ...IN_MUNICIPAL_FIXTURES,
  ...IN_SCHOOLS_FIXTURES,
  ...IN_SPECIAL_DISTRICTS_FIXTURES,
  ...IN_COURTS_FIXTURES,
  ...IN_PARTY_FIXTURES,
];
