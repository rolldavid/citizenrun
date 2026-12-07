// Every Pennsylvania fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays.
import type { RulesFixture } from '../../types.ts';
import { PA_COUNTIES_FIXTURES } from './counties/index.ts';
import { PA_COURTS_FIXTURES } from './courts/index.ts';
import { PA_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { PA_PARTY_FIXTURES } from './party/index.ts';
import { PA_SCHOOLS_FIXTURES } from './schools/index.ts';
import { PA_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { PA_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  PA_COUNTIES_FIXTURES,
  PA_COURTS_FIXTURES,
  PA_MUNICIPAL_FIXTURES,
  PA_PARTY_FIXTURES,
  PA_SCHOOLS_FIXTURES,
  PA_SPECIAL_DISTRICTS_FIXTURES,
  PA_STATEWIDE_FIXTURES,
};

/** Every fixture of every family. */
export const PA_FIXTURES: readonly RulesFixture[] = [
  ...PA_STATEWIDE_FIXTURES,
  ...PA_COUNTIES_FIXTURES,
  ...PA_MUNICIPAL_FIXTURES,
  ...PA_SCHOOLS_FIXTURES,
  ...PA_SPECIAL_DISTRICTS_FIXTURES,
  ...PA_COURTS_FIXTURES,
  ...PA_PARTY_FIXTURES,
];
