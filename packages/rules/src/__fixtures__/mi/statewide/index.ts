// Every fixture of Michigan's statewide family, in file-name order (PIPE-rules-fixtures rule 1). The
// published calendars are MI_STATEWIDE_FIXTURES; the hand-worked statute cases (D-969) are apart.
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as primary2022 } from './2022-primary.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';
import { fixture as conventionStatute2030 } from './2030-convention-statute.fixtures.ts';

export const MI_STATEWIDE_FIXTURES: readonly RulesFixture[] = [
  general2022,
  primary2022,
  general2024,
  primary2024,
  general2026,
  primary2026,
];

export const MI_STATEWIDE_STATUTE_CASES: readonly RulesFixture[] = [conventionStatute2030];
