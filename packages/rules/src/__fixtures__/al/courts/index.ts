// Every fixture of Alabama's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as courts2022Statewide } from './2022-statewide.fixtures.ts';
import { fixture as courts2024Statewide } from './2024-statewide.fixtures.ts';
import { fixture as courts2026Statewide } from './2026-statewide.fixtures.ts';

export const AL_COURTS_FIXTURES: readonly RulesFixture[] = [
  courts2022Statewide,
  courts2024Statewide,
  courts2026Statewide,
];
