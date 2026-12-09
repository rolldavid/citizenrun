// Every fixture of New Jersey's party family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as primary2023 } from './2023-primary-party.fixtures.ts';
import { fixture as primary2024 } from './2024-primary-party.fixtures.ts';
import { fixture as primary2025 } from './2025-primary-party.fixtures.ts';
import { fixture as primary2026 } from './2026-primary-party.fixtures.ts';
import { fixture as primary2027 } from './2027-primary-party.fixtures.ts';

export const NJ_PARTY_FIXTURES: readonly RulesFixture[] = [
  primary2023,
  primary2024,
  primary2025,
  primary2026,
  primary2027,
];
