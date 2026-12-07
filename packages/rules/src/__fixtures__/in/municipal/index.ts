// Every fixture of Indiana's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as calendar2022 } from './2022-calendar.fixtures.ts';
import { fixture as calendar2023 } from './2023-calendar.fixtures.ts';
import { fixture as calendar2026 } from './2026-calendar.fixtures.ts';
import { fixture as calendar2027 } from './2027-calendar.fixtures.ts';

export const IN_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  calendar2022,
  calendar2023,
  calendar2026,
  calendar2027,
];
