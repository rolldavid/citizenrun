// Every fixture of Oklahoma's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as associateJudge2022 } from './2022-associate-district-judge.fixtures.ts';
import { fixture as districtJudge2022 } from './2022-district-judge.fixtures.ts';
import { fixture as retention2024 } from './2024-retention.fixtures.ts';
import { fixture as associateJudge2026 } from './2026-associate-district-judge.fixtures.ts';
import { fixture as districtJudge2026 } from './2026-district-judge.fixtures.ts';

export { OK_COURTS_STATUTE_CASES } from './statute-cases.ts';

export const OK_COURTS_FIXTURES: readonly RulesFixture[] = [
  associateJudge2022,
  districtJudge2022,
  retention2024,
  associateJudge2026,
  districtJudge2026,
];

/**
 * The cases whose published date moved over an Oklahoma holiday the federal list lacks: none. No
 * date of a published filing period moved: the period runs from a Wednesday to the next Friday in
 * the first half of April, when neither list holds a holiday (D-951).
 */
export const OK_COURTS_STATE_TEST_CASES: readonly string[] = [];
