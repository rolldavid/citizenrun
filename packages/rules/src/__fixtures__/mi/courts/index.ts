// Every fixture of Michigan's courts family, in file-name order (PIPE-rules-fixtures rule 1). The
// 2020 calendar's fixtures are exported apart: the federal and Michigan holiday lists start in 2021,
// so they run in the state test once its holiday list reaches 2020 (D-1000 item 3).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2020 } from './2020-general.fixtures.ts';
import { fixture as primary2020 } from './2020-primary.fixtures.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as primary2022 } from './2022-primary.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';
import { fixture as justiceStatute2030 } from './2030-justice-statute.fixtures.ts';

export const MI_COURTS_FIXTURES: readonly RulesFixture[] = [
  general2022,
  primary2022,
  general2024,
  primary2024,
  general2026,
  primary2026,
];

/** The hand-worked statute cases (D-967, D-969), passed with the published fixtures. */
export const MI_COURTS_STATUTE_CASES: readonly RulesFixture[] = [justiceStatute2030];

/** The 2020 calendar's fixtures, for the state test once its holidays reach 2020. */
export const MI_COURTS_2020_FIXTURES: readonly RulesFixture[] = [general2020, primary2020];
