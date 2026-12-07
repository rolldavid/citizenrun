// Every Montana fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays.
import type { RulesFixture } from '../../types.ts';
import { MT_COUNTIES_FIXTURES } from './counties/index.ts';
import { MT_COURTS_FIXTURES } from './courts/index.ts';
import { MT_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { MT_PARTY_FIXTURES } from './party/index.ts';
import { MT_SCHOOLS_FIXTURES } from './schools/index.ts';
import { MT_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { MT_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  MT_COUNTIES_FIXTURES,
  MT_COURTS_FIXTURES,
  MT_MUNICIPAL_FIXTURES,
  MT_PARTY_FIXTURES,
  MT_SCHOOLS_FIXTURES,
  MT_SPECIAL_DISTRICTS_FIXTURES,
  MT_STATEWIDE_FIXTURES,
};

export const MT_FIXTURES: readonly RulesFixture[] = [
  ...MT_STATEWIDE_FIXTURES,
  ...MT_COUNTIES_FIXTURES,
  ...MT_MUNICIPAL_FIXTURES,
  ...MT_SCHOOLS_FIXTURES,
  ...MT_SPECIAL_DISTRICTS_FIXTURES,
  ...MT_COURTS_FIXTURES,
  ...MT_PARTY_FIXTURES,
];
