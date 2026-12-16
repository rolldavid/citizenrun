// Every fixture of Kansas's statewide family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as filing2020 } from './2020-filing.fixtures.ts';
import { fixture as guide2022 } from './2022-guide.fixtures.ts';
import { fixture as redistricted2022 } from './2022-redistricted.fixtures.ts';
import { fixture as canvass2024 } from './2024-canvass.fixtures.ts';
import { fixture as filing2024 } from './2024-filing.fixtures.ts';
import { fixture as independent2024 } from './2024-independent.fixtures.ts';
import { fixture as candidates2026 } from './2026-candidates.fixtures.ts';
import { fixture as canvass2026 } from './2026-canvass.fixtures.ts';

export const KS_STATEWIDE_FIXTURES: readonly RulesFixture[] = [
  filing2020,
  guide2022,
  redistricted2022,
  canvass2024,
  filing2024,
  independent2024,
  candidates2026,
  canvass2026,
];
