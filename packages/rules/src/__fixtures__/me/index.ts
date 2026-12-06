// Every Maine fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays.
import type { RulesFixture } from '../../types.ts';
import { ME_COUNTIES_FIXTURES } from './counties/index.ts';
import { ME_COURTS_FIXTURES } from './courts/index.ts';
import { ME_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { ME_PARTY_FIXTURES } from './party/index.ts';
import { ME_SCHOOLS_FIXTURES } from './schools/index.ts';
import { ME_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { ME_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  ME_COUNTIES_FIXTURES,
  ME_COURTS_FIXTURES,
  ME_MUNICIPAL_FIXTURES,
  ME_PARTY_FIXTURES,
  ME_SCHOOLS_FIXTURES,
  ME_SPECIAL_DISTRICTS_FIXTURES,
  ME_STATEWIDE_FIXTURES,
};

/** Every fixture of every family. */
export const ME_FIXTURES: readonly RulesFixture[] = [
  ...ME_STATEWIDE_FIXTURES,
  ...ME_COUNTIES_FIXTURES,
  ...ME_MUNICIPAL_FIXTURES,
  ...ME_SCHOOLS_FIXTURES,
  ...ME_SPECIAL_DISTRICTS_FIXTURES,
  ...ME_COURTS_FIXTURES,
  ...ME_PARTY_FIXTURES,
];
