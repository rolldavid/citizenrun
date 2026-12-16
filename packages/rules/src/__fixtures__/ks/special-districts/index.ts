// Every fixture of Kansas's special-district family, in file-name order (PIPE-rules-fixtures rule
// 1), and the declaration of each rule they exercise (PIPE-rules-fixtures rule 5). Water District
// No. 1 of Johnson County's elections are fixtured from the Johnson County Election Office's
// publications of 2021 to 2026; its declaration deadline is published in reach for 2023 and 2025
// only, so the rule is declared over those years with a statute case for 2021 (D-967, D-969), 2025
// being its published roll. The annual meetings of conservation and cemetery districts have no
// fixed day and give no contest, so they have no fixture and no declaration.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as waterOne2021Statute } from './2021-water-one-statute.fixtures.ts';
import { fixture as waterOne2021 } from './2021-water-one.fixtures.ts';
import { fixture as waterOne2023 } from './2023-water-one.fixtures.ts';
import { fixture as waterOne2024 } from './2024-water-one.fixtures.ts';
import { fixture as waterOne2025 } from './2025-water-one.fixtures.ts';
import { fixture as waterOne2026 } from './2026-water-one.fixtures.ts';

export const KS_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  waterOne2021Statute,
  waterOne2021,
  waterOne2023,
  waterOne2024,
  waterOne2025,
  waterOne2026,
];

/** One declaration per (track set, track) pair the fixtures exercise. */
export const KS_SPECIAL_DISTRICTS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ks.ks_district_water_one.nonpartisan',
    trackSet: 'ks_district_water_one',
    track: 'nonpartisan',
    rolled: {
      sparse: true,
      publishedYears: [2023, 2025],
      awaited:
        "The Johnson County Election Office's candidate packet or election page stating the board's declaration deadline for 2021, and for 2027 once it is published",
      // June 1, 2025 was a Sunday: the Election Office's page gives Monday, June 2 at noon.
      roll: {
        caseId: 'ks-2025-water-one-declaration',
        field: 'closesOn',
        unrolled: '2025-06-01',
        direction: 'next_business_day',
      },
      reason:
        'The board is elected in odd-numbered years only, and two publications in reach state its declaration deadline (2023, 2025); the 2021 statute case makes three contest years, and 2025 is the published roll',
    },
  },
];

/**
 * The cases whose published date moved over a Kansas holiday the federal list lacks: none
 * (D-951).
 */
export const KS_SPECIAL_DISTRICTS_STATE_TEST_CASES: readonly string[] = [];
