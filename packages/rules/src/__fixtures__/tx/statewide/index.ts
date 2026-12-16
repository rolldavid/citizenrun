// Every fixture of Texas's statewide family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';
import { fixture as primary2028 } from './2028-primary.fixtures.ts';

export const TX_STATEWIDE_FIXTURES: readonly RulesFixture[] = [
  primary2024,
  primary2026,
  primary2028,
];
