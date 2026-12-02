// Ohio's deadline rules (PIPE-rules-api; D-950, D-951): the base module composed with the rules
// parts of the office families that add schedules or track sets of their own, in the family order
// (counties, courts). The statewide, municipal, schools, special-district and party families name
// only the base's ids. The legal holidays are the base's (R.C. 1.14).
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { ohBaseRules } from './oh/base.ts';
import { ohCountiesPart } from './oh/counties.ts';
import { ohCourtsPart } from './oh/courts.ts';

export const ohRules: StateRules = composeStateRules({
  state: 'OH',
  holidays: (year) => ohBaseRules.holidays(year),
  base: ohBaseRules,
  parts: [ohCountiesPart, ohCourtsPart],
});
