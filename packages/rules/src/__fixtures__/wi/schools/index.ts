// Every fixture of Wisconsin's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as frederic2024 } from './2024-spring-frederic.fixtures.ts';
import { fixture as statewide2025 } from './2025-spring-statewide.fixtures.ts';
import { fixture as nicolet2026 } from './2026-spring-nicolet.fixtures.ts';
import { fixture as cedarburg2027 } from './2027-spring-cedarburg.fixtures.ts';

export const WI_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  frederic2024,
  statewide2025,
  nicolet2026,
  cedarburg2027,
];
