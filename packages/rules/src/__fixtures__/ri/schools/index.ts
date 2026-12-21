// Every fixture of Rhode Island's school and education family, in file-name order
// (PIPE-rules-fixtures rule 1): the Department of State's 2022 press releases, its 2024 and 2026
// calendar guides, and the City of Providence's school board election page.
import type { RulesFixture } from '../../../types.ts';
import { fixture as declarations2022 } from './2022-declarations.fixtures.ts';
import { fixture as papers2022 } from './2022-nomination-papers.fixtures.ts';
import { fixture as election2024 } from './2024-election.fixtures.ts';
import { fixture as providence2024 } from './2024-providence.fixtures.ts';
import { fixture as election2026 } from './2026-election.fixtures.ts';

export const RI_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  declarations2022,
  papers2022,
  election2024,
  providence2024,
  election2026,
];

/** No case's published date moved over a Rhode Island holiday the federal list lacks. */
export const RI_SCHOOLS_STATE_TEST_CASES: readonly string[] = [];

export { RI_SCHOOLS_DECLARED_RULES } from './declarations.ts';
