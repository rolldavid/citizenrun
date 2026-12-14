// Every fixture of Wisconsin's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as partisan2022 } from './2022-partisan.fixtures.ts';
import { fixture as spring2022 } from './2022-spring.fixtures.ts';
import { fixture as partisan2024 } from './2024-partisan.fixtures.ts';
import { fixture as spring2024 } from './2024-spring.fixtures.ts';
import { fixture as partisan2026 } from './2026-partisan.fixtures.ts';
import { fixture as spring2026 } from './2026-spring.fixtures.ts';

export const WI_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  partisan2022,
  spring2022,
  partisan2024,
  spring2024,
  partisan2026,
  spring2026,
];

/**
 * The cases whose published date moved over a Wisconsin holiday the federal list lacks: none. The
 * one published date that moved (June 1, 2024, a Saturday) moved over a weekend.
 */
export const WI_COUNTIES_STATE_TEST_CASES: readonly string[] = [];
