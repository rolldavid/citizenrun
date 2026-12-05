// Every South Dakota fixture, by office family in the family order (statewide, counties,
// municipal, schools, special districts, courts, party; D-950). The state test runs them all
// through the composed module with the state's own holidays.
import type { RulesFixture } from '../../types.ts';
import { SD_COUNTIES_FIXTURES } from './counties/index.ts';
import { SD_COURTS_FIXTURES } from './courts/index.ts';
import { SD_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { SD_PARTY_FIXTURES } from './party/index.ts';
import { SD_SCHOOLS_FIXTURES } from './schools/index.ts';
import { SD_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { SD_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  SD_COUNTIES_FIXTURES,
  SD_COURTS_FIXTURES,
  SD_MUNICIPAL_FIXTURES,
  SD_PARTY_FIXTURES,
  SD_SCHOOLS_FIXTURES,
  SD_SPECIAL_DISTRICTS_FIXTURES,
  SD_STATEWIDE_FIXTURES,
};

/** Every fixture of every family. */
export const SD_FIXTURES: readonly RulesFixture[] = [
  ...SD_STATEWIDE_FIXTURES,
  ...SD_COUNTIES_FIXTURES,
  ...SD_MUNICIPAL_FIXTURES,
  ...SD_SCHOOLS_FIXTURES,
  ...SD_SPECIAL_DISTRICTS_FIXTURES,
  ...SD_COURTS_FIXTURES,
  ...SD_PARTY_FIXTURES,
];
