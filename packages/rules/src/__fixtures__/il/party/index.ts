// Every fixture of Illinois's party family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as committee2022 } from './2022-general-primary-committee.fixtures.ts';
import { fixture as committee2024 } from './2024-general-primary-committee.fixtures.ts';
import { fixture as committee2026 } from './2026-general-primary-committee.fixtures.ts';

export const IL_PARTY_FIXTURES: readonly RulesFixture[] = [
  committee2022,
  committee2024,
  committee2026,
];
