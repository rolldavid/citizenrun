// Every fixture of Alaska's statewide family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as legislature2022 } from './2022-legislature.fixtures.ts';
import { fixture as notice2024 } from './2024-notice.fixtures.ts';
import { fixture as offices2024 } from './2024-offices.fixtures.ts';
import { fixture as congress2026 } from './2026-congress.fixtures.ts';
import { fixture as governor2026 } from './2026-governor.fixtures.ts';
import { fixture as legislature2026 } from './2026-legislature.fixtures.ts';

export const AK_STATEWIDE_FIXTURES: readonly RulesFixture[] = [
  legislature2022,
  notice2024,
  offices2024,
  congress2026,
  governor2026,
  legislature2026,
];
