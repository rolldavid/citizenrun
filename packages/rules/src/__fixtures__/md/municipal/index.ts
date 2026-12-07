// Every fixture of Maryland's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
// Only Baltimore City's offices have computed contests; every other municipality's schedule gives
// none (PIPE-rules-fixtures rule 7).
import type { RulesFixture } from '../../../types.ts';
import { fixture as presidential2016 } from './2016-presidential.fixtures.ts';
import { fixture as presidential2020 } from './2020-presidential.fixtures.ts';
import { fixture as presidential2024 } from './2024-presidential.fixtures.ts';

export const MD_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  presidential2016,
  presidential2020,
  presidential2024,
];
