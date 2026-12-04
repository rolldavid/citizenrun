// Every fixture of Minnesota's special-district family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';

export const MN_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  general2022,
  general2024,
  general2026,
];
