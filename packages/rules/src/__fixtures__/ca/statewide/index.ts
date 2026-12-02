// Every fixture of California's statewide family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as offices2026 } from './2026-offices.fixtures.ts';

export const CA_STATEWIDE_FIXTURES: readonly RulesFixture[] = [primary2024, offices2026];
