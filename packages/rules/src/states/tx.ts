// Texas's deadline rules (PIPE-rules-api; D-950, D-951): the base module composed alone, so the
// office families can add their rules parts beside it. The holidays are the base's (Election Code
// § 1.006).
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { txBaseRules } from './tx/base.ts';

export const txRules: StateRules = composeStateRules({
  state: 'TX',
  holidays: (year) => txBaseRules.holidays(year),
  parts: [],
  base: txBaseRules,
});
