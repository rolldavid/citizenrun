// Every fixture of Wisconsin's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as spring2021 } from './2021-spring.fixtures.ts';
import { fixture as spring2024 } from './2024-spring.fixtures.ts';
import { fixture as spring2025 } from './2025-spring.fixtures.ts';
import { fixture as spring2026 } from './2026-spring.fixtures.ts';

export const WI_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  spring2021,
  spring2024,
  spring2025,
  spring2026,
];
