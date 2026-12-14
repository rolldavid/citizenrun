// Every fixture of Alabama's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as municipal2016 } from './2016-municipal.fixtures.ts';
import { fixture as municipal2020 } from './2020-municipal.fixtures.ts';
import { fixture as municipal2025 } from './2025-municipal.fixtures.ts';

export const AL_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  municipal2016,
  municipal2020,
  municipal2025,
];
