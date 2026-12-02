// Every fixture of Illinois's counties family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as cookBoards2022 } from './2022-general-cook-boards.fixtures.ts';
import { fixture as cookBoardOfReviewPrimary2024 } from './2024-general-primary-cook-board-of-review.fixtures.ts';
import { fixture as cookBoards2026 } from './2026-general-cook-boards.fixtures.ts';
import { fixture as cookBoardOfReviewPrimary2026 } from './2026-general-primary-cook-board-of-review.fixtures.ts';

export const IL_COUNTIES_FIXTURES: readonly RulesFixture[] = [
  cookBoards2022,
  cookBoardOfReviewPrimary2024,
  cookBoards2026,
  cookBoardOfReviewPrimary2026,
];
