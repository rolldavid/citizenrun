// Every Delaware fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (1 Del. C. § 501, applied by 15 Del. C. § 102).
// The courts and party families have no fixture: the voters elect no judge, and a party's county
// committee is chosen by the party itself with no filing deadline.
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../types.ts';
import { DE_COUNTIES_FIXTURES, DE_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { DE_COURTS_FIXTURES } from './courts/index.ts';
import {
  DE_MUNICIPAL_DECLARED_RULES,
  DE_MUNICIPAL_FIXTURES,
  DE_MUNICIPAL_STATE_TEST_CASES,
} from './municipal/index.ts';
import { DE_PARTY_FIXTURES } from './party/index.ts';
import {
  DE_SCHOOLS_DECLARED_RULES,
  DE_SCHOOLS_FIXTURES,
  DE_SCHOOLS_STATE_TEST_CASES,
} from './schools/index.ts';
import {
  DE_SPECIAL_DISTRICTS_DECLARED_RULES,
  DE_SPECIAL_DISTRICTS_FIXTURES,
  DE_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from './special-districts/index.ts';
import {
  DE_STATEWIDE_DECLARED_RULES,
  DE_STATEWIDE_FIXTURES,
  DE_STATEWIDE_STATE_TEST_CASES,
} from './statewide/index.ts';

export {
  DE_COUNTIES_FIXTURES,
  DE_COURTS_FIXTURES,
  DE_MUNICIPAL_DECLARED_RULES,
  DE_MUNICIPAL_FIXTURES,
  DE_PARTY_FIXTURES,
  DE_SCHOOLS_DECLARED_RULES,
  DE_SCHOOLS_FIXTURES,
  DE_SPECIAL_DISTRICTS_DECLARED_RULES,
  DE_SPECIAL_DISTRICTS_FIXTURES,
  DE_STATEWIDE_DECLARED_RULES,
  DE_STATEWIDE_FIXTURES,
};

/** Every fixture of every family, in the family order. */
export const DE_FIXTURES: readonly RulesFixture[] = [
  ...DE_STATEWIDE_FIXTURES,
  ...DE_COUNTIES_FIXTURES,
  ...DE_MUNICIPAL_FIXTURES,
  ...DE_SCHOOLS_FIXTURES,
  ...DE_SPECIAL_DISTRICTS_FIXTURES,
  ...DE_COURTS_FIXTURES,
  ...DE_PARTY_FIXTURES,
];

/**
 * The counties family's roll declarations, as its family test declares them (its fixture folder
 * exports none): the notification of candidacy never moves; the unaffiliated petition moved in 2024
 * and the write-in declaration in 2026, each over a Sunday.
 */
export const DE_COUNTIES_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'de.de_county_partisan.party_primary',
    trackSet: 'de_county_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Notice of candidacy closes at noon on the second Tuesday in July (July 8 to 14); no federal legal public holiday and no Delaware legal holiday (1 Del. C. § 501) falls on a Tuesday from July 8 to 14.',
    },
  },
  {
    id: 'de.de_county_partisan.independent',
    trackSet: 'de_county_partisan',
    track: 'independent',
    rolled: {
      caseId: 'de-2024-general-new-castle-county-executive',
      field: 'closesOn',
      unrolled: '2024-09-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'de.de_county_partisan.write_in',
    trackSet: 'de_county_partisan',
    track: 'write_in',
    rolled: {
      caseId: 'de-2026-general-new-castle-county-council-district-1',
      field: 'closesOn',
      unrolled: '2026-09-20',
      direction: 'next_business_day',
    },
  },
];

/**
 * Every family's roll declarations, in the family order (the courts and party families declare
 * none, and the special-districts family's list is empty).
 */
export const DE_DECLARED_RULES: readonly RuleDeclaration[] = [
  ...DE_STATEWIDE_DECLARED_RULES,
  ...DE_COUNTIES_DECLARED_RULES,
  ...DE_MUNICIPAL_DECLARED_RULES,
  ...DE_SCHOOLS_DECLARED_RULES,
  ...DE_SPECIAL_DISTRICTS_DECLARED_RULES,
];

/**
 * Every case the families left for the state test: none. No published date of a fixture moved over
 * a Delaware holiday the federal list lacks, and the courts and party families have no fixture.
 */
export const DE_STATE_TEST_CASES: readonly string[] = [
  ...DE_STATEWIDE_STATE_TEST_CASES,
  ...DE_COUNTIES_STATE_TEST_CASES,
  ...DE_MUNICIPAL_STATE_TEST_CASES,
  ...DE_SCHOOLS_STATE_TEST_CASES,
  ...DE_SPECIAL_DISTRICTS_STATE_TEST_CASES,
];
