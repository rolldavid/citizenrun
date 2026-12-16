// Every fixture of Oklahoma's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as clerks2024 } from './2024-clerks.fixtures.ts';
import { fixture as commissioner2022 } from './2022-commissioner.fixtures.ts';
import { fixture as commissioner2024 } from './2024-commissioner.fixtures.ts';
import { fixture as county2022 } from './2022-county.fixtures.ts';
import { fixture as county2026 } from './2026-county.fixtures.ts';
import { fixture as districtAttorney2022 } from './2022-district-attorney.fixtures.ts';
import { fixture as districtAttorney2026 } from './2026-district-attorney.fixtures.ts';
import { fixture as sheriff2024 } from './2024-sheriff.fixtures.ts';

export const OK_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  commissioner2022,
  county2022,
  districtAttorney2022,
  clerks2024,
  commissioner2024,
  sheriff2024,
  county2026,
  districtAttorney2026,
];

/**
 * The cases whose published date moved over an Oklahoma holiday the federal list lacks: none. No
 * date of a published filing period moved: the period runs from a Wednesday to the next Friday in
 * the first half of April, when neither list holds a holiday (D-951).
 */
export const OK_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
