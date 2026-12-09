// Every fixture of Nevada's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as reno2022 } from './2022-reno.fixtures.ts';
import { fixture as reno2024 } from './2024-reno.fixtures.ts';
import { fixture as boulderCity2026 } from './2026-boulder-city.fixtures.ts';
import { fixture as reno2026 } from './2026-reno.fixtures.ts';

export const NV_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  reno2022,
  reno2024,
  boulderCity2026,
  reno2026,
];
