// California's deadline rules (PIPE-rules-api; D-950, D-951): the base module composed with the
// rules parts of the office families that add schedules of their own, in the family order
// (statewide, counties). The municipal, schools, special-district, courts and party families name
// only the base's ids. The State holidays are the base's (Government Code sections 6700 and 6701).
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { caBaseRules } from './ca/base.ts';
import { caCountiesPart } from './ca/counties.ts';
import { caStatewidePart } from './ca/statewide.ts';

export const caRules: StateRules = composeStateRules({
  state: 'CA',
  holidays: (year) => caBaseRules.holidays(year),
  base: caBaseRules,
  parts: [caStatewidePart, caCountiesPart],
});
