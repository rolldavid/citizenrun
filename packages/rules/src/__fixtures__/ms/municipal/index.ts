// Every fixture of Mississippi's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as municipal2017 } from './2017-municipal.fixtures.ts';
import { fixture as municipal2021 } from './2021-municipal.fixtures.ts';
import { fixture as municipal2025 } from './2025-municipal.fixtures.ts';

export const MS_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  municipal2017,
  municipal2021,
  municipal2025,
];
