// Every fixture of Texas's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as houston2023 } from './2023-houston-general.fixtures.ts';
import { fixture as november2027 } from './2027-november.fixtures.ts';
import { fixture as sanAntonio2029 } from './2029-san-antonio.fixtures.ts';

export const TX_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  houston2023,
  november2027,
  sanAntonio2029,
];
