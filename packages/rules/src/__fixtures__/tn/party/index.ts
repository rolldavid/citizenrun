// Every fixture of Tennessee's party family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as committee2018 } from './2018-august-primary-committee.fixtures.ts';
import { fixture as committee2022 } from './2022-august-primary-committee.fixtures.ts';
import { fixture as primary2024 } from './2024-august-primary.fixtures.ts';
import { fixture as committee2026 } from './2026-august-primary-committee.fixtures.ts';

export const TN_PARTY_FIXTURES: readonly RulesFixture[] = [
  committee2018,
  committee2022,
  primary2024,
  committee2026,
];
