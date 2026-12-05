// Every fixture of Tennessee's statewide family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as keyDates2022 } from './2022-key-dates.fixtures.ts';
import { fixture as keyDates2024 } from './2024-key-dates.fixtures.ts';
import { fixture as keyDates2026 } from './2026-key-dates.fixtures.ts';
import { fixture as usHouseSpecial2026 } from './2026-us-house-special.fixtures.ts';

export const TN_STATEWIDE_FIXTURES: readonly RulesFixture[] = [
  keyDates2022,
  keyDates2024,
  keyDates2026,
  usHouseSpecial2026,
];
