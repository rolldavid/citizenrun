// Every fixture of Maryland's special-district family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as friendshipHeights2025 } from './2025-friendship-heights.fixtures.ts';
import { fixture as drummond2026 } from './2026-drummond.fixtures.ts';
import { fixture as friendshipHeights2027 } from './2027-friendship-heights.fixtures.ts';

/** The fixtures the family test runs on the federal holiday list; none depends on a state holiday. */
export const MD_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  friendshipHeights2025,
  drummond2026,
  friendshipHeights2027,
];

/** No published date of this family moved over a Maryland holiday the federal list lacks. */
export const MD_SPECIAL_DISTRICTS_STATE_FIXTURES: readonly RulesFixture[] = [];
