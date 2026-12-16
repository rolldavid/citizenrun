// Every fixture of Rhode Island's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as declarations2022 } from './2022-declarations.fixtures.ts';
import { fixture as papers2022 } from './2022-nomination-papers.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';

export const RI_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  declarations2022,
  papers2022,
  general2024,
  primary2024,
  general2026,
  primary2026,
];
