// Every fixture of Connecticut's municipal family, in file-name order (PIPE-rules-fixtures rule 1):
// the Secretary of the State's municipal election calendars of November 2021, 2023 and 2025 and of
// May 2021, 2023, 2025 and 2027, and the registrars' dates in its 2022, 2024 and 2026 state election
// calendars.
import type { RulesFixture } from '../../../types.ts';
import { fixture as may2021 } from './2021-may.fixtures.ts';
import { fixture as municipal2021 } from './2021-municipal.fixtures.ts';
import { fixture as registrars2022 } from './2022-registrars.fixtures.ts';
import { fixture as may2023 } from './2023-may.fixtures.ts';
import { fixture as municipal2023 } from './2023-municipal.fixtures.ts';
import { fixture as registrars2024 } from './2024-registrars.fixtures.ts';
import { fixture as may2025 } from './2025-may.fixtures.ts';
import { fixture as municipal2025 } from './2025-municipal.fixtures.ts';
import { fixture as registrars2026 } from './2026-registrars.fixtures.ts';
import { fixture as may2027 } from './2027-may.fixtures.ts';

export const CT_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  may2021,
  municipal2021,
  registrars2022,
  may2023,
  municipal2023,
  registrars2024,
  may2025,
  municipal2025,
  registrars2026,
  may2027,
];

/**
 * No case's published date moved over a Connecticut holiday the federal list lacks: the one
 * published roll (May 2027) is off a Sunday.
 */
export const CT_MUNICIPAL_STATE_TEST_CASES: readonly string[] = [];

export { CT_MUNICIPAL_DECLARED_RULES } from './declarations.ts';
