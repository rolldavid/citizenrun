// Every fixture of Pennsylvania's statewide family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2018 } from './2018-general.fixtures.ts';
import { fixture as primary2018 } from './2018-primary.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';

export const PA_STATEWIDE_FIXTURES: readonly RulesFixture[] = [
  general2018,
  primary2018,
  general2024,
  primary2024,
  general2026,
  primary2026,
];
