// Every fixture of Utah's statewide family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2020 } from './2020-general.fixtures.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as primary2022 } from './2022-primary.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as generalCalendar2026 } from './2026-general-calendar.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';

export const UT_STATEWIDE_FIXTURES: readonly RulesFixture[] = [
  general2020,
  general2022,
  primary2022,
  general2024,
  primary2024,
  generalCalendar2026,
  general2026,
  primary2026,
];
