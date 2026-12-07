// Every fixture of Hawaii's municipal family, in file-name order (PIPE-rules-fixtures rule 1). No
// published date of these fixtures moved over a state holiday the federal list lacks, so no case is
// left to the state test.
import type { RulesFixture } from '../../../types.ts';
import { fixture as calendar2022 } from './2022-calendar.fixtures.ts';
import { fixture as manual2024 } from './2024-candidates-manual.fixtures.ts';
import { fixture as manual2026 } from './2026-candidates-manual.fixtures.ts';

export const HI_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  calendar2022,
  manual2024,
  manual2026,
];
