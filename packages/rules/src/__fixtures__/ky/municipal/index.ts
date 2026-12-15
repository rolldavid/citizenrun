// Every fixture of Kentucky's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as city2022 } from './2022-city.fixtures.ts';
import { fixture as city2024 } from './2024-city.fixtures.ts';
import { fixture as city2026 } from './2026-city.fixtures.ts';

export const KY_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [city2022, city2024, city2026];
