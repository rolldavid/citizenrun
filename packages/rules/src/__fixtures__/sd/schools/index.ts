// Every fixture of South Dakota's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as schoolBoard2024 } from './2024-school-board.fixtures.ts';
import { fixture as schoolBoard2026 } from './2026-school-board.fixtures.ts';
import { fixture as schoolBoard2027 } from './2027-school-board.fixtures.ts';

export const SD_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  schoolBoard2024,
  schoolBoard2026,
  schoolBoard2027,
];
