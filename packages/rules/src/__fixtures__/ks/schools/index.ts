// Every fixture of Kansas's school and education family, in file-name order (PIPE-rules-fixtures
// rule 1), and the declaration of each rule they exercise (PIPE-rules-fixtures rule 5). The school
// and community college elections are fixtured from the county election offices' calendars of 2021,
// 2023 and 2025 (the Secretary of State publishes no odd-year calendar), the State Board of
// Education's from the Secretary of State's 2022, 2024 and 2026 publications.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as local2021 } from './2021-local.fixtures.ts';
import { fixture as stateBoardDeadline2022 } from './2022-state-board-deadline.fixtures.ts';
import { fixture as stateBoard2022 } from './2022-state-board.fixtures.ts';
import { fixture as local2023 } from './2023-local.fixtures.ts';
import { fixture as independentStatute } from './2024-2026-independent-statute.fixtures.ts';
import { fixture as stateBoardDeadline2024 } from './2024-state-board-deadline.fixtures.ts';
import { fixture as stateBoard2024 } from './2024-state-board.fixtures.ts';
import { fixture as local2025 } from './2025-local.fixtures.ts';
import { fixture as stateBoard2026 } from './2026-state-board.fixtures.ts';

export const KS_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  local2021,
  stateBoardDeadline2022,
  stateBoard2022,
  local2023,
  independentStatute,
  stateBoardDeadline2024,
  stateBoard2024,
  local2025,
  stateBoard2026,
];

/** One declaration per (track set, track) pair the fixtures exercise. */
export const KS_SCHOOLS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ks.ks_school_nonpartisan.nonpartisan',
    trackSet: 'ks_school_nonpartisan',
    track: 'nonpartisan',
    // June 1, 2025 was a Sunday; the Sedgwick County calendar dates the deadline Monday, June 2.
    rolled: {
      caseId: 'ks-2025-board',
      field: 'closesOn',
      unrolled: '2025-06-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ks.ks_school_state_partisan.party_primary',
    trackSet: 'ks_school_state_partisan',
    track: 'party_primary',
    // June 1, 2024 was a Saturday; the Secretary of State dates the deadline Monday, June 3.
    rolled: {
      caseId: 'ks-2024-state-board-primary',
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ks.ks_school_state_partisan.independent',
    trackSet: 'ks_school_state_partisan',
    track: 'independent',
    rolled: {
      sparse: true,
      publishedYears: [2022],
      awaited:
        'A Secretary of State or county election office publication that states the independent filing deadline of 2024, 2026 or a later year',
      reason:
        'Only the 2022 candidate guide in reach states the independent deadline; the 2024 and 2026 statute cases make up the three contest years',
      roll: {
        never: true,
        fields: ['closesOn'],
        reason:
          'The deadline is the Monday preceding the first Tuesday of August, from July 31 to August 6; no federal or Kansas holiday falls from July 31 to August 6',
      },
    },
  },
];
