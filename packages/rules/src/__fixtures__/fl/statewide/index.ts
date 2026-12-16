// Every fixture of Florida's statewide family, in file-name order (PIPE-rules-fixtures rule 1).
// FL_STATEWIDE_FIXTURES holds the state offices' qualifying; FL_STATEWIDE_FEDERAL_FIXTURES holds the
// seats in Congress, whose rules no declaration form covers yet, and stays out of the suite until
// one does.
import type { RulesFixture } from '../../../types.ts';
import { fixture as federal2020 } from './2020-federal.fixtures.ts';
import { fixture as general2020 } from './2020-general.fixtures.ts';
import { fixture as primary2020 } from './2020-primary.fixtures.ts';
import { fixture as federal2022 } from './2022-federal.fixtures.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as primary2022 } from './2022-primary.fixtures.ts';
import { fixture as federal2024 } from './2024-federal.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as federal2026 } from './2026-federal.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';

export const FL_STATEWIDE_FIXTURES: readonly RulesFixture[] = [
  general2020,
  primary2020,
  general2022,
  primary2022,
  general2024,
  primary2024,
  general2026,
  primary2026,
];

export const FL_STATEWIDE_FEDERAL_FIXTURES: readonly RulesFixture[] = [
  federal2020,
  federal2022,
  federal2024,
  federal2026,
];
