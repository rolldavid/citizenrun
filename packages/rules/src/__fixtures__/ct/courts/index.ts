// Every fixture of Connecticut's courts family, in file-name order (PIPE-rules-fixtures rule 1):
// the Secretary of the State's 2018, 2022, 2024 and 2026 state election calendars.
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2018 } from './2018-general.fixtures.ts';
import { fixture as primary2018 } from './2018-primary.fixtures.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as primary2022 } from './2022-primary.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';

export const CT_COURTS_FIXTURES: readonly RulesFixture[] = [
  general2018,
  primary2018,
  general2022,
  primary2022,
  general2024,
  general2026,
  primary2026,
];

/** No case's published date moved over a Connecticut holiday the federal list lacks. */
export const CT_COURTS_STATE_TEST_CASES: readonly string[] = [];

export { CT_COURTS_DECLARED_RULES } from './declarations.ts';
