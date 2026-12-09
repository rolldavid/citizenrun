// Every fixture of Arizona's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as greenlee2022 } from './2022-greenlee.fixtures.ts';
import { fixture as greenlee2024 } from './2024-greenlee.fixtures.ts';
import { fixture as marana2024 } from './2024-marana.fixtures.ts';
import { fixture as greenlee2026 } from './2026-greenlee.fixtures.ts';
import { fixture as scottsdale2026 } from './2026-scottsdale.fixtures.ts';

export const AZ_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  greenlee2022,
  greenlee2024,
  marana2024,
  greenlee2026,
  scottsdale2026,
];
