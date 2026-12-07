// Every fixture of West Virginia's party family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as filing2014 } from './2014-filing-period.fixtures.ts';
import { fixture as dates2014 } from './2014-primary-dates.fixtures.ts';
import { fixture as guide2022 } from './2022-primary-guide.fixtures.ts';
import { fixture as guide2024 } from './2024-primary-guide.fixtures.ts';
import { fixture as calendar2026 } from './2026-primary-calendar.fixtures.ts';

export const WV_PARTY_FIXTURES: readonly RulesFixture[] = [
  filing2014,
  dates2014,
  guide2022,
  guide2024,
  calendar2026,
];
