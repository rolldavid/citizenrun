// Every fixture of New Jersey's statewide family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as general2023 } from './2023-general.fixtures.ts';
import { fixture as primary2023 } from './2023-primary.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as general2025 } from './2025-general.fixtures.ts';
import { fixture as primary2025 } from './2025-primary.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';
import { fixture as general2027 } from './2027-general.fixtures.ts';
import { fixture as primary2027 } from './2027-primary.fixtures.ts';

export const NJ_STATEWIDE_FIXTURES: readonly RulesFixture[] = [
  general2023,
  primary2023,
  general2024,
  primary2024,
  general2025,
  primary2025,
  general2026,
  primary2026,
  general2027,
  primary2027,
];
