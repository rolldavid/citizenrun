// Every fixture of Delaware's municipal family, in file-name order (PIPE-rules-fixtures rule 1): the
// Department of Elections' election calendars of 2016, 2020 and 2024, the years Wilmington elects
// its mayor, council and treasurer. No other municipality's contest is computed (D-330).
import type { RulesFixture } from '../../../types.ts';
import { fixture as wilmington2016 } from './2016-wilmington.fixtures.ts';
import { fixture as wilmington2020 } from './2020-wilmington.fixtures.ts';
import { fixture as wilmington2024 } from './2024-wilmington.fixtures.ts';

export const DE_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  wilmington2016,
  wilmington2020,
  wilmington2024,
];

/** No case's published date moved over a Delaware holiday the federal list lacks. */
export const DE_MUNICIPAL_STATE_TEST_CASES: readonly string[] = [];

export { DE_MUNICIPAL_DECLARED_RULES } from './declarations.ts';
