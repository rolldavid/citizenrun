// Every Minnesota fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays.
import type { RulesFixture } from '../../types.ts';
import { MN_COUNTIES_FIXTURES } from './counties/index.ts';
import { MN_COURTS_FIXTURES } from './courts/index.ts';
import { MN_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { MN_PARTY_FIXTURES } from './party/index.ts';
import { MN_SCHOOLS_FIXTURES } from './schools/index.ts';
import { MN_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { MN_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  MN_COUNTIES_FIXTURES,
  MN_COURTS_FIXTURES,
  MN_MUNICIPAL_FIXTURES,
  MN_PARTY_FIXTURES,
  MN_SCHOOLS_FIXTURES,
  MN_SPECIAL_DISTRICTS_FIXTURES,
  MN_STATEWIDE_FIXTURES,
};

/** Every fixture of every family. */
export const MN_FIXTURES: readonly RulesFixture[] = [
  ...MN_STATEWIDE_FIXTURES,
  ...MN_COUNTIES_FIXTURES,
  ...MN_MUNICIPAL_FIXTURES,
  ...MN_SCHOOLS_FIXTURES,
  ...MN_SPECIAL_DISTRICTS_FIXTURES,
  ...MN_COURTS_FIXTURES,
  ...MN_PARTY_FIXTURES,
];
