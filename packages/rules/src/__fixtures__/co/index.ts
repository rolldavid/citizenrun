// Every Colorado fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays.
import type { RulesFixture } from '../../types.ts';
import { CO_COUNTIES_FIXTURES } from './counties/index.ts';
import { CO_COURTS_FIXTURES } from './courts/index.ts';
import { CO_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { CO_PARTY_FIXTURES } from './party/index.ts';
import { CO_SCHOOLS_FIXTURES } from './schools/index.ts';
import { CO_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { CO_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  CO_COUNTIES_FIXTURES,
  CO_COURTS_FIXTURES,
  CO_MUNICIPAL_FIXTURES,
  CO_PARTY_FIXTURES,
  CO_SCHOOLS_FIXTURES,
  CO_SPECIAL_DISTRICTS_FIXTURES,
  CO_STATEWIDE_FIXTURES,
};

/** Every fixture of every family. */
export const CO_FIXTURES: readonly RulesFixture[] = [
  ...CO_STATEWIDE_FIXTURES,
  ...CO_COUNTIES_FIXTURES,
  ...CO_MUNICIPAL_FIXTURES,
  ...CO_SCHOOLS_FIXTURES,
  ...CO_SPECIAL_DISTRICTS_FIXTURES,
  ...CO_COURTS_FIXTURES,
  ...CO_PARTY_FIXTURES,
];
