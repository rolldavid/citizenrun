// Every fixture of Oklahoma's special-district family, in file-name order (PIPE-rules-fixtures rule
// 1), and the declaration of each rule they exercise (PIPE-rules-fixtures rule 5). The conservation
// district elections are fixtured from the Conservation Commission's notices of 2022, 2024, 2025
// and 2026. The fire protection district elections have one published calendar in reach, the State
// Election Board's 2023 packet, so the rule is declared over it with statute cases for 2024, 2026
// and 2027 (D-967, D-969), 2027 being its first roll.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as conservation2022 } from './2022-conservation.fixtures.ts';
import { fixture as fire2023 } from './2023-fire.fixtures.ts';
import { fixture as conservation2024 } from './2024-conservation.fixtures.ts';
import { fixture as fire2024 } from './2024-fire-statute.fixtures.ts';
import { fixture as conservation2025 } from './2025-conservation.fixtures.ts';
import { fixture as conservation2026 } from './2026-conservation.fixtures.ts';
import { fixture as fire2026 } from './2026-fire-statute.fixtures.ts';
import { fixture as fire2027 } from './2027-fire-statute.fixtures.ts';

export const OK_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  conservation2022,
  fire2023,
  conservation2024,
  fire2024,
  conservation2025,
  conservation2026,
  fire2026,
  fire2027,
];

/** One declaration per (track set, track) pair the fixtures exercise. */
export const OK_SPECIAL_DISTRICTS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ok.ok_district_conservation.nonpartisan',
    trackSet: 'ok_district_conservation',
    track: 'nonpartisan',
    // May 14, 2022 is a Saturday: the Commission's 2022 notice closes the period on Friday May 13.
    rolled: {
      caseId: 'ok-2022-conservation',
      field: 'closesOn',
      unrolled: '2022-05-14',
      direction: 'previous_business_day',
    },
  },
  {
    id: 'ok.ok_district_fire.nonpartisan',
    trackSet: 'ok_district_fire',
    track: 'nonpartisan',
    rolled: {
      sparse: true,
      publishedYears: [2023],
      awaited:
        "The State Election Board's fire protection district candidate filing packets of 2024 onward, which its candidate filing page posts each July and its archive does not keep",
      roll: {
        caseId: 'ok-2027-fire-statute',
        field: 'opensOn',
        unrolled: '2027-07-05',
        direction: 'next_business_day',
      },
      reason:
        'Only the 2023 packet is published in reach; the 2024 and 2026 statute cases make three contest years, and 2027 is the first year the first Monday after Independence Day is a holiday (July 5, observed)',
    },
  },
];

/**
 * The cases whose published date moved over an Oklahoma holiday the federal list lacks: none
 * (D-951).
 */
export const OK_SPECIAL_DISTRICTS_STATE_TEST_CASES: readonly string[] = [];
