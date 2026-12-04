// Every fixture of Minnesota's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as duluth2023 } from './2023-general-duluth.fixtures.ts';
import { fixture as olmsted2024 } from './2024-general-olmsted.fixtures.ts';
import { fixture as general2026 } from './2026-general-northfield.fixtures.ts';
import { fixture as minneapolis2026 } from './2026-primary-minneapolis.fixtures.ts';

export const MN_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  duluth2023,
  olmsted2024,
  general2026,
  minneapolis2026,
];
