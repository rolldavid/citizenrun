// Every fixture of Utah's municipal family, in file-name order (PIPE-rules-fixtures rule 1). The
// 2019 fixture predates the federal holiday list the family test runs on: the state test runs it
// with Utah's holidays.
import type { RulesFixture } from '../../../types.ts';
import { fixture as municipal2019 } from './2019-municipal.fixtures.ts';
import { fixture as municipal2021 } from './2021-municipal.fixtures.ts';
import { fixture as municipal2023 } from './2023-municipal.fixtures.ts';
import { fixture as calendar2025 } from './2025-calendar.fixtures.ts';
import { fixture as municipal2025 } from './2025-municipal.fixtures.ts';

export const UT_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  municipal2021,
  municipal2023,
  calendar2025,
  municipal2025,
];

/** Fixtures whose cases only the state test, with Utah's holidays, can run. */
export const UT_MUNICIPAL_STATE_TEST_FIXTURES: readonly RulesFixture[] = [municipal2019];
