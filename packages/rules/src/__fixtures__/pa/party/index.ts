// Every fixture of Pennsylvania's party family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as primary2018 } from './2018-primary-party.fixtures.ts';
import { fixture as primary2022 } from './2022-primary-party.fixtures.ts';
import { fixture as primary2024 } from './2024-primary-party.fixtures.ts';
import { fixture as primary2026 } from './2026-primary-party.fixtures.ts';

export const PA_PARTY_FIXTURES: readonly RulesFixture[] = [
  primary2018,
  primary2022,
  primary2024,
  primary2026,
];
