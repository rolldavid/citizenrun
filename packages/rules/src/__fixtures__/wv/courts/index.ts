// Every fixture of West Virginia's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as courts2020 } from './2020-judicial.fixtures.ts';
import { fixture as courts2024 } from './2024-judicial.fixtures.ts';
import { fixture as courts2026 } from './2026-judicial.fixtures.ts';
import { fixture as certificate2032 } from './2032-certificate-statute.fixtures.ts';
import { fixture as writeIn2032 } from './2032-write-in-statute.fixtures.ts';

export const WV_COURTS_FIXTURES: readonly RulesFixture[] = [
  courts2020,
  courts2024,
  courts2026,
  certificate2032,
  writeIn2032,
];

export { STATE_TEST_CASES as WV_COURTS_STATE_TEST_CASES } from './2020-judicial.fixtures.ts';
