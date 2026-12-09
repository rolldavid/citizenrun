// Every fixture of Georgia's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as municipal2021 } from './2021-municipal.fixtures.ts';
import { fixture as municipal2023 } from './2023-municipal.fixtures.ts';
import { fixture as municipal2025 } from './2025-municipal.fixtures.ts';

export const GA_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  municipal2021,
  municipal2023,
  municipal2025,
];
