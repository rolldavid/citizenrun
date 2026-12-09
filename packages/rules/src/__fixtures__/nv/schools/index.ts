// Every fixture of Nevada's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as clarkDates2022 } from './2022-clark-dates.fixtures.ts';
import { fixture as clarkGuide2024 } from './2024-clark-guide.fixtures.ts';
import { fixture as clarkGuide2026 } from './2026-clark-guide.fixtures.ts';

export const NV_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  clarkDates2022,
  clarkGuide2024,
  clarkGuide2026,
];
