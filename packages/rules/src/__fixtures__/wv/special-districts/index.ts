// Every fixture of West Virginia's special-district family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as primary2022 } from './2022-primary.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';

/** The fixtures the family test runs on the federal holiday list; none depends on a state holiday. */
export const WV_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  primary2022,
  primary2024,
  primary2026,
];
