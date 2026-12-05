// Every fixture of Utah's school and education family, in file-name order (PIPE-rules-fixtures rule 1).
// The unaffiliated deadlines of 2024 and 2026 moved over Utah's own Juneteenth holiday, which the
// federal list the family test runs on lacks: the state test runs them with Utah's holidays, with
// the 2022 case of the same rule and its declaration below.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as unaffiliated2022 } from './2022-general-state-board-unaffiliated.fixtures.ts';
import { fixture as stateBoard2022 } from './2022-regular-state-board.fixtures.ts';
import { fixture as unaffiliated2024 } from './2024-general-state-board-unaffiliated.fixtures.ts';
import { fixture as stateBoard2024 } from './2024-regular-state-board.fixtures.ts';
import { fixture as localBoard2026 } from './2026-calendar-local-board.fixtures.ts';
import { fixture as unaffiliated2026 } from './2026-general-state-board-unaffiliated.fixtures.ts';
import { fixture as stateBoard2026 } from './2026-regular-state-board.fixtures.ts';

export const UT_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  stateBoard2022,
  stateBoard2024,
  localBoard2026,
  stateBoard2026,
];

/** Fixtures whose cases only the state test, with Utah's holidays, can run. */
export const UT_SCHOOLS_STATE_TEST_FIXTURES: readonly RulesFixture[] = [
  unaffiliated2022,
  unaffiliated2024,
  unaffiliated2026,
];

/**
 * The declaration of the rule the state-test fixtures exercise: June 15, 2026 was Utah's Juneteenth
 * holiday, and the 2026 calendar moves the deadline to June 16 (Utah Code 20A-1-104(4)).
 */
export const UT_SCHOOLS_STATE_TEST_DECLARATIONS: readonly RuleDeclaration[] = [
  {
    id: 'ut.ut_school_state_board.independent',
    trackSet: 'ut_school_state_board',
    track: 'independent',
    rolled: {
      caseId: 'ut-2026-general-stateBoardDistrict1-unaffiliated',
      field: 'closesOn',
      unrolled: '2026-06-15',
      direction: 'next_business_day',
    },
  },
];
