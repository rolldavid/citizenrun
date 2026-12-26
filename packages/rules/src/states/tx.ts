// Texas's deadline rules (PIPE-rules-api; D-950, D-951): the base module with the rules parts of
// the office families composed beside it in the family order (statewide, counties, municipal,
// schools, special districts, courts), with the holidays of Election Code § 1.006 the statewide
// family serves from the base. The party family adds no part: its offices name the base's ids.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { txBaseRules } from './tx/base.ts';
import { txCountiesPart } from './tx/counties.ts';
import { txCourtsPart } from './tx/courts.ts';
import { txHolidays } from './tx/holidays.ts';
import { txMunicipalPart } from './tx/municipal.ts';
import { txSchoolsPart } from './tx/schools.ts';
import { txSpecialDistrictsPart } from './tx/special-districts.ts';
import { txStatewidePart } from './tx/statewide.ts';

export { TX_NOVEMBER_SPECIAL_DISTRICTS } from './tx/november-districts.ts';

export const txRules: StateRules = composeStateRules({
  state: 'TX',
  holidays: txHolidays,
  parts: [
    txStatewidePart,
    txCountiesPart,
    txMunicipalPart,
    txSchoolsPart,
    txSpecialDistrictsPart,
    txCourtsPart,
  ],
  base: txBaseRules,
});
