// Every fixture of Texas's party family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as partyOfficers2024 } from './2024-primary-party-officers.fixtures.ts';
import { fixture as partyOfficers2026 } from './2026-primary-party-officers.fixtures.ts';
import { fixture as partyOfficers2028 } from './2028-primary-party-officers.fixtures.ts';

export const TX_PARTY_FIXTURES: readonly RulesFixture[] = [
  partyOfficers2024,
  partyOfficers2026,
  partyOfficers2028,
];
