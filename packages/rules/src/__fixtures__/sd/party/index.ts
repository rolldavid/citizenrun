// Every fixture of South Dakota's party family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as primary2022 } from './2022-primary-precinct-committee.fixtures.ts';
import { fixture as primary2024 } from './2024-primary-precinct-committee.fixtures.ts';
import { fixture as primary2026 } from './2026-primary-precinct-committee.fixtures.ts';

export const SD_PARTY_FIXTURES: readonly RulesFixture[] = [primary2022, primary2024, primary2026];
