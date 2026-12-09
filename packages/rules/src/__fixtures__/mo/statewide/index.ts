// Every fixture of Missouri's statewide family, in file-name order (PIPE-rules-fixtures rule 1),
// and the statute cases kept apart from them (D-967, D-969).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as primary2022 } from './2022-primary.fixtures.ts';
import { fixture as writeIn2024 } from './2024-general-write-in.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as writeIn2026 } from './2026-general-write-in.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';
import { statuteCases } from './statute-cases.ts';

/** The fixtures taken from the Secretary of State's published calendars and candidate sheets. */
export const MO_STATEWIDE_FIXTURES: readonly RulesFixture[] = [
  general2022,
  primary2022,
  writeIn2024,
  general2024,
  primary2024,
  writeIn2026,
  general2026,
  primary2026,
];

/** The statute case of 2022's write-in deadline, whose sheet is not in reach (D-967, D-969). */
export const MO_STATEWIDE_STATUTE_CASES: readonly RulesFixture[] = [statuteCases];
