// Every District of Columbia fixture, by office family in the family order (statewide, counties,
// municipal, schools, special districts, courts, party; D-950). The state test runs them all
// through the composed module with the District's own holidays.
import type { RulesFixture } from '../../types.ts';
import { DC_COUNTIES_FIXTURES } from './counties/index.ts';
import { DC_COURTS_FIXTURES } from './courts/index.ts';
import { DC_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { DC_PARTY_FIXTURES } from './party/index.ts';
import { DC_SCHOOLS_FIXTURES } from './schools/index.ts';
import { DC_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { DC_STATEWIDE_FIXTURES, DC_STATEWIDE_STATUTE_CASES } from './statewide/index.ts';

export {
  DC_COUNTIES_FIXTURES,
  DC_COURTS_FIXTURES,
  DC_MUNICIPAL_FIXTURES,
  DC_PARTY_FIXTURES,
  DC_SCHOOLS_FIXTURES,
  DC_SPECIAL_DISTRICTS_FIXTURES,
  DC_STATEWIDE_FIXTURES,
  DC_STATEWIDE_STATUTE_CASES,
};

/** Every fixture of every family taken from a published calendar. */
export const DC_FIXTURES: readonly RulesFixture[] = [
  ...DC_STATEWIDE_FIXTURES,
  ...DC_COUNTIES_FIXTURES,
  ...DC_MUNICIPAL_FIXTURES,
  ...DC_SCHOOLS_FIXTURES,
  ...DC_SPECIAL_DISTRICTS_FIXTURES,
  ...DC_COURTS_FIXTURES,
  ...DC_PARTY_FIXTURES,
];
