// Illinois's deadline rules (PIPE-rules-api; D-950, D-951): the base module composed with the
// rules parts of the office families that add schedules or track sets of their own, in the family
// order (counties, municipal, schools, party). The statewide, special-district and courts families
// name only the base's ids. The State holidays are the base's (10 ILCS 5/1-6).
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { ilBaseRules } from './il/base.ts';
import { ilCountiesPart } from './il/counties.ts';
import { ilMunicipalPart } from './il/municipal.ts';
import { ilPartyPart } from './il/party.ts';
import { ilSchoolsPart } from './il/schools.ts';

export const ilRules: StateRules = composeStateRules({
  state: 'IL',
  holidays: (year) => ilBaseRules.holidays(year),
  base: ilBaseRules,
  parts: [ilCountiesPart, ilMunicipalPart, ilSchoolsPart, ilPartyPart],
});
