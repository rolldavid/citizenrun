// Every fixture of the District of Columbia's municipal family, in file-name order
// (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';

export const DC_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  general2022,
  general2024,
  general2026,
];
