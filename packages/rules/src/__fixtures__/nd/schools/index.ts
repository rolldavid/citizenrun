// Every fixture of North Dakota's school and education family, in file-name order (PIPE-rules-fixtures
// rule 1), and the family's rule declarations (PIPE-rules-fixtures rule 5).
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as schoolBoard2022 } from './2022-school-board.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';
import { fixture as superintendent2032 } from './2032-superintendent-statute.fixtures.ts';
import { fixture as writeIn2032 } from './2032-superintendent-write-in-statute.fixtures.ts';

export const ND_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  schoolBoard2022,
  general2024,
  primary2024,
  general2026,
  primary2026,
  superintendent2032,
  writeIn2032,
];

/**
 * The cases whose published date moved over a North Dakota holiday the federal list lacks: none.
 * The first filing day moved off New Year's Day, which both lists hold.
 */
export const ND_SCHOOLS_STATE_TEST_CASES: readonly string[] = [];

const SUPERINTENDENT_AWAITED =
  "The Secretary of State's 2028 calendar once published, and the 2016 and 2020 calendars (read in their archived copies), which the holiday calendars of 2021 to 2100 cannot reach";
const SPARSE_REASON =
  'The office is elected every fourth year; the 2024 calendar and the 2026 guide (an unexpired term) are the published years in reach, and the 2032 statute cases make the third contest year';

/** One declaration per (track set, track) pair the fixtures exercise. */
export const ND_SCHOOLS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nd.nd_school_statewide.nonpartisan',
    trackSet: 'nd_school_statewide',
    track: 'nonpartisan',
    rolled: {
      sparse: true,
      publishedYears: [2024, 2026],
      awaited: SUPERINTENDENT_AWAITED,
      reason: SPARSE_REASON,
      // The 2024 calendar: "*The first day to file petitions falls on a state holiday making the
      // next business day the first permissible filing day."
      roll: {
        caseId: 'nd-2024-primary-superintendent-petition',
        field: 'opensOn',
        unrolled: '2024-01-01',
        direction: 'next_business_day',
      },
    },
  },
  {
    id: 'nd.nd_school_statewide.write_in',
    trackSet: 'nd_school_statewide',
    track: 'write_in',
    rolled: {
      sparse: true,
      publishedYears: [2024, 2026],
      awaited: SUPERINTENDENT_AWAITED,
      reason: SPARSE_REASON,
      roll: {
        never: true,
        fields: ['closesOn'],
        reason:
          'The twenty-first day before a Tuesday election is a Tuesday: May 18 to 24 before the primary (June 8 to 14), October 12 to 18 before the general (November 2 to 8). No holiday of N.D.C.C. 1-03-01 or of the federal list falls on a Tuesday in those weeks.',
      },
    },
  },
];
