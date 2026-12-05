// Every fixture of Illinois's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as consolidatedPrimary2023 } from './2023-consolidated-primary.fixtures.ts';
import { fixture as consolidatedPrimary2025 } from './2025-consolidated-primary.fixtures.ts';
import { fixture as consolidatedPrimary2027 } from './2027-consolidated-primary.fixtures.ts';

export const IL_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  consolidatedPrimary2023,
  consolidatedPrimary2025,
  consolidatedPrimary2027,
];
