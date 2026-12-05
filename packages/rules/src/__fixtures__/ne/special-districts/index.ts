// Every fixture of Nebraska's special-district family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as primaryWriteIn2022 } from './2022-primary-write-in.fixtures.ts';
import { fixture as primary2022 } from './2022-primary.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';

/** The fixtures the family test runs on the federal holiday list. */
export const NE_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  general2022,
  primary2022,
  general2024,
  primary2024,
  general2026,
  primary2026,
];

/** A published date a Nebraska holiday the federal list lacks moved: the state test runs it. */
export const NE_SPECIAL_DISTRICTS_STATE_FIXTURES: readonly RulesFixture[] = [primaryWriteIn2022];
