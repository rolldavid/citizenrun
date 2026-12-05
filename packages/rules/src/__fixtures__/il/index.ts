// Every Illinois fixture, in file-name order (PIPE-rules-fixtures rule 1), and the fixtures of
// the office families whose rules parts the module composes (D-950).
import type { RulesFixture } from '../../types.ts';
import { IL_COUNTIES_FIXTURES } from './counties/index.ts';
import { IL_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { IL_PARTY_FIXTURES } from './party/index.ts';
import { IL_SCHOOLS_FIXTURES } from './schools/index.ts';
import { fixture as generalPrimaryCommittee2022 } from './2022-general-primary-committee.fixtures.ts';
import { fixture as generalPrimary2022 } from './2022-general-primary.fixtures.ts';
import { fixture as generalRetention2022 } from './2022-general-retention.fixtures.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as consolidatedPrimaryWriteIn2023 } from './2023-consolidated-primary-write-in.fixtures.ts';
import { fixture as consolidatedPrimary2023 } from './2023-consolidated-primary.fixtures.ts';
import { fixture as consolidated2023 } from './2023-consolidated.fixtures.ts';
import { fixture as generalPrimaryCommittee2024 } from './2024-general-primary-committee.fixtures.ts';
import { fixture as generalPrimary2024 } from './2024-general-primary.fixtures.ts';
import { fixture as generalRetention2024 } from './2024-general-retention.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as consolidatedPrimaryWriteIn2025 } from './2025-consolidated-primary-write-in.fixtures.ts';
import { fixture as consolidatedPrimary2025 } from './2025-consolidated-primary.fixtures.ts';
import { fixture as consolidated2025 } from './2025-consolidated.fixtures.ts';
import { fixture as generalPrimaryCommittee2026 } from './2026-general-primary-committee.fixtures.ts';
import { fixture as generalPrimary2026 } from './2026-general-primary.fixtures.ts';
import { fixture as generalRetention2026 } from './2026-general-retention.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as consolidatedPrimaryWriteIn2027 } from './2027-consolidated-primary-write-in.fixtures.ts';
import { fixture as consolidatedPrimary2027 } from './2027-consolidated-primary.fixtures.ts';
import { fixture as consolidated2027 } from './2027-consolidated.fixtures.ts';

export const IL_FIXTURES: readonly RulesFixture[] = [
  generalPrimaryCommittee2022,
  generalPrimary2022,
  generalRetention2022,
  general2022,
  consolidatedPrimaryWriteIn2023,
  consolidatedPrimary2023,
  consolidated2023,
  generalPrimaryCommittee2024,
  generalPrimary2024,
  generalRetention2024,
  general2024,
  consolidatedPrimaryWriteIn2025,
  consolidatedPrimary2025,
  consolidated2025,
  generalPrimaryCommittee2026,
  generalPrimary2026,
  generalRetention2026,
  general2026,
  consolidatedPrimaryWriteIn2027,
  consolidatedPrimary2027,
  consolidated2027,
];

export { IL_COUNTIES_FIXTURES, IL_MUNICIPAL_FIXTURES, IL_PARTY_FIXTURES, IL_SCHOOLS_FIXTURES };

/** The families' fixtures, in the family order (counties, municipal, schools, party). */
export const IL_FAMILY_FIXTURES: readonly RulesFixture[] = [
  ...IL_COUNTIES_FIXTURES,
  ...IL_MUNICIPAL_FIXTURES,
  ...IL_SCHOOLS_FIXTURES,
  ...IL_PARTY_FIXTURES,
];
