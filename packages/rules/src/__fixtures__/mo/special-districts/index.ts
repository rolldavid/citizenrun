// Every fixture of Missouri's special-district family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as april2022 } from './2022-april.fixtures.ts';
import { fixture as april2023 } from './2023-april.fixtures.ts';
import { fixture as april2024 } from './2024-april.fixtures.ts';
import { fixture as april2025 } from './2025-april.fixtures.ts';
import { fixture as april2026 } from './2026-april.fixtures.ts';
import { fixture as april2027 } from './2027-april.fixtures.ts';

/** The fixtures the family test runs on the federal holiday list; none depends on a state holiday. */
export const MO_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  april2022,
  april2023,
  april2024,
  april2025,
  april2026,
  april2027,
];
