// Every fixture of Wisconsin's statewide family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as partisan2022 } from './2022-partisan.fixtures.ts';
import { fixture as partisan2024 } from './2024-partisan.fixtures.ts';
import { fixture as partisan2026 } from './2026-partisan.fixtures.ts';

export const WI_STATEWIDE_FIXTURES: readonly RulesFixture[] = [
  partisan2022,
  partisan2024,
  partisan2026,
];
