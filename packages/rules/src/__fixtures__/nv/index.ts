// Every Nevada fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (NRS 236.015), with the counties family's statute
// cases (D-967, D-969) as the family test runs them. No family left a case that moves only over a
// Nevada holiday the federal list lacks.
import type { RulesFixture } from '../../types.ts';
import {
  NV_COUNTIES_FIXTURES,
  NV_COUNTIES_STATE_TEST_CASES,
  NV_COUNTIES_STATUTE_CASES,
} from './counties/index.ts';
import { NV_COURTS_FIXTURES } from './courts/index.ts';
import { NV_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { NV_PARTY_FIXTURES } from './party/index.ts';
import { NV_SCHOOLS_FIXTURES } from './schools/index.ts';
import { NV_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { NV_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  NV_COUNTIES_FIXTURES,
  NV_COUNTIES_STATE_TEST_CASES,
  NV_COUNTIES_STATUTE_CASES,
  NV_COURTS_FIXTURES,
  NV_MUNICIPAL_FIXTURES,
  NV_PARTY_FIXTURES,
  NV_SCHOOLS_FIXTURES,
  NV_SPECIAL_DISTRICTS_FIXTURES,
  NV_STATEWIDE_FIXTURES,
};

/** Every published fixture of every family, in the family order. */
export const NV_FIXTURES: readonly RulesFixture[] = [
  ...NV_STATEWIDE_FIXTURES,
  ...NV_COUNTIES_FIXTURES,
  ...NV_MUNICIPAL_FIXTURES,
  ...NV_SCHOOLS_FIXTURES,
  ...NV_SPECIAL_DISTRICTS_FIXTURES,
  ...NV_COURTS_FIXTURES,
  ...NV_PARTY_FIXTURES,
];

/** The published fixtures and the counties family's statute cases, as the state suite reads them. */
export const NV_SUITE_FIXTURES: readonly RulesFixture[] = [
  ...NV_FIXTURES,
  ...NV_COUNTIES_STATUTE_CASES,
];
