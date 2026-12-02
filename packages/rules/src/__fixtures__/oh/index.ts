// Every Ohio fixture of this folder, in file-name order (PIPE-rules-fixtures rule 1), and the
// fixtures of the office families whose rules parts the module composes (D-950).
import type { RulesFixture } from '../../types.ts';
import { OH_COUNTIES_FIXTURES } from './counties/index.ts';
import { OH_COURTS_FIXTURES } from './courts/index.ts';
import { fixture as primaryParties2020 } from './2020-primary-parties.fixtures.ts';
import { fixture as primary2020 } from './2020-primary.fixtures.ts';
import { fixture as municipalGeneral2021 } from './2021-municipal-general.fixtures.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as primaryParties2022 } from './2022-primary-parties.fixtures.ts';
import { fixture as primary2022 } from './2022-primary.fixtures.ts';
import { fixture as municipalGeneral2023 } from './2023-municipal-general.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primaryParties2024 } from './2024-primary-parties.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as municipalGeneral2025 } from './2025-municipal-general.fixtures.ts';
import { fixture as municipalPrimary2025 } from './2025-municipal-primary.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primaryParties2026 } from './2026-primary-parties.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';

export const OH_FIXTURES: readonly RulesFixture[] = [
  primaryParties2020,
  primary2020,
  municipalGeneral2021,
  general2022,
  primaryParties2022,
  primary2022,
  municipalGeneral2023,
  general2024,
  primaryParties2024,
  primary2024,
  municipalGeneral2025,
  municipalPrimary2025,
  general2026,
  primaryParties2026,
  primary2026,
];

export { OH_COUNTIES_FIXTURES, OH_COURTS_FIXTURES };

/** The families' fixtures, in the family order (counties, courts). */
export const OH_FAMILY_FIXTURES: readonly RulesFixture[] = [
  ...OH_COUNTIES_FIXTURES,
  ...OH_COURTS_FIXTURES,
];
