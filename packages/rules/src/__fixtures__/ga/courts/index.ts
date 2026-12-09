// Every fixture of Georgia's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as nonpartisan2022 } from './2022-nonpartisan.fixtures.ts';
import { fixture as nonpartisan2024 } from './2024-nonpartisan.fixtures.ts';
import { fixture as nonpartisan2026 } from './2026-nonpartisan.fixtures.ts';

export const GA_COURTS_FIXTURES: readonly RulesFixture[] = [
  nonpartisan2022,
  nonpartisan2024,
  nonpartisan2026,
];
