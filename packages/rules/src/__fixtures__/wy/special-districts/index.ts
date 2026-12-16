// Every fixture of Wyoming's special-district family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as senior2020 } from './2020-senior-general.fixtures.ts';
import { fixture as senior2022 } from './2022-senior-general.fixtures.ts';
import { fixture as senior2024 } from './2024-senior-general.fixtures.ts';
import { fixture as senior2026 } from './2026-senior-general.fixtures.ts';

/**
 * The general elections on which senior citizen service districts elect their trustees. No fixture
 * gives a director election of the Special District Elections Act: each district chooses its day
 * (W.S. 22-29-112(a)), so the part gives no contest for one, and no published filing case can be
 * proved on the module; the family test checks that window by hand.
 */
export const WY_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  senior2020,
  senior2022,
  senior2024,
  senior2026,
];
