// Every fixture of Georgia's statewide family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as primary2022 } from './2022-general-primary.fixtures.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as primary2024 } from './2024-general-primary.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2026 } from './2026-general-primary.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';

export const GA_STATEWIDE_FIXTURES: readonly RulesFixture[] = [
  primary2022,
  general2022,
  primary2024,
  general2024,
  primary2026,
  general2026,
];
