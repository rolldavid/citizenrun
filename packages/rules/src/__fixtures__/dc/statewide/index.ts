// Every fixture of the District of Columbia's statewide family, in file-name order
// (PIPE-rules-fixtures rule 1), and the statute cases kept apart from them (D-967, D-969).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';
import { statuteCases } from './statute-cases.ts';

/** The fixtures taken from the Board's published calendars. */
export const DC_STATEWIDE_FIXTURES: readonly RulesFixture[] = [
  general2024,
  primary2024,
  general2026,
  primary2026,
];

/** The statute cases of 2022, whose calendars are not in reach (D-967, D-969). */
export const DC_STATEWIDE_STATUTE_CASES: readonly RulesFixture[] = [statuteCases];
