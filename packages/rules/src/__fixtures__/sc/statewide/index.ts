// Every fixture of South Carolina's statewide family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as calendar2018 } from './2018-calendar.fixtures.ts';
import { fixture as calendar2020 } from './2020-calendar.fixtures.ts';
import { fixture as calendar2022 } from './2022-calendar.fixtures.ts';
import { fixture as calendar2024 } from './2024-calendar.fixtures.ts';
import { fixture as calendar2026 } from './2026-calendar.fixtures.ts';

export const SC_STATEWIDE_FIXTURES: readonly RulesFixture[] = [
  calendar2018,
  calendar2020,
  calendar2022,
  calendar2024,
  calendar2026,
];
