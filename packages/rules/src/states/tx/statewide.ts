// Texas's statewide family part (D-950, D-951). Every office of the family's fragment names a
// schedule and a track set the base module exports: the executive offices, the Railroad
// Commissioners, the legislature and Congress are elected at the general election for state
// officers and nominated at the primaries (`tx_state_general`, `tx_partisan`), and the Employees
// Retirement System's elected trustees are chosen in elections the system's board holds
// (`tx_no_public_election`). The part adds no schedule or track set of its own, so the base answers
// every id. It answers the run plan of `pension-board`, the family's type whose plan is its own: a
// trustee files nothing the Election Code sets out, so there is no state template and the API uses
// the generic one (PIPE-runplan-format).
import type { StateRulesPart } from '../../compose.ts';

/** The office types whose run plan this part answers. */
export const TX_STATEWIDE_RUN_PLAN_TYPES: readonly string[] = ['pension-board'];

export const txStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [],
  trackSets: [],
  runPlanOfficeTypes: TX_STATEWIDE_RUN_PLAN_TYPES,
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};
