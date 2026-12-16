// Every fixture of Arkansas's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as municipal2022 } from './2022-municipal.fixtures.ts';
import { fixture as municipal2024 } from './2024-municipal.fixtures.ts';
import { fixture as municipal2026 } from './2026-municipal.fixtures.ts';

export const AR_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  municipal2022,
  municipal2024,
  municipal2026,
];
