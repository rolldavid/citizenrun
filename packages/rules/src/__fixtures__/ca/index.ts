// Every California fixture of this folder, in file-name order (PIPE-rules-fixtures rule 1), and
// the fixtures of the office families whose rules parts the module composes (D-950).
import type { RulesFixture } from '../../types.ts';
import { CA_STATEWIDE_FIXTURES } from './statewide/index.ts';
import { fixture as primary2016OrangeCounty } from './2016-primary-orange-county.fixtures.ts';
import { fixture as primary2016 } from './2016-primary.fixtures.ts';
import { fixture as general2018 } from './2018-general.fixtures.ts';
import { fixture as primary2018OrangeCounty } from './2018-primary-orange-county.fixtures.ts';
import { fixture as primary2018 } from './2018-primary.fixtures.ts';
import { fixture as primary2020OrangeCounty } from './2020-primary-orange-county.fixtures.ts';
import { fixture as primary2020 } from './2020-primary.fixtures.ts';
import { fixture as general2022 } from './2022-general.fixtures.ts';
import { fixture as primary2022 } from './2022-primary.fixtures.ts';
import { fixture as civicDates2024 } from './2024-civic-dates.fixtures.ts';
import { fixture as primary2024SanFrancisco } from './2024-primary-san-francisco.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026SantaCruz } from './2026-primary-santa-cruz.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';

export const CA_FIXTURES: readonly RulesFixture[] = [
  primary2016OrangeCounty,
  primary2016,
  general2018,
  primary2018OrangeCounty,
  primary2018,
  primary2020OrangeCounty,
  primary2020,
  general2022,
  primary2022,
  civicDates2024,
  primary2024SanFrancisco,
  primary2024,
  general2026,
  primary2026SantaCruz,
  primary2026,
];

/** The families' fixtures, in the family order (statewide; the counties part has none). */
export const CA_FAMILY_FIXTURES: readonly RulesFixture[] = [...CA_STATEWIDE_FIXTURES];
