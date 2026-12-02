// Every fixture of Illinois's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as college2023 } from './2023-consolidated-college.fixtures.ts';
import { fixture as college2025 } from './2025-consolidated-college.fixtures.ts';
import { fixture as college2027 } from './2027-consolidated-college.fixtures.ts';

export const IL_SCHOOLS_FIXTURES: readonly RulesFixture[] = [college2023, college2025, college2027];
