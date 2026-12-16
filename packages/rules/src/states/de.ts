// Delaware's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the statewide family's holidays (the legal holidays of
// 1 Del. C. § 501, applied by 15 Del. C. § 102). No base module: every schedule and track set
// belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { deCountiesPart } from './de/counties.ts';
import { deCourtsPart } from './de/courts.ts';
import { deHolidays } from './de/holidays.ts';
import { deMunicipalPart } from './de/municipal.ts';
import { dePartyPart } from './de/party.ts';
import { deSchoolsPart } from './de/schools.ts';
import { deSpecialDistrictsPart } from './de/special-districts.ts';
import { deStatewidePart } from './de/statewide.ts';

export const deRules: StateRules = composeStateRules({
  state: 'DE',
  holidays: deHolidays,
  parts: [
    deStatewidePart,
    deCountiesPart,
    deMunicipalPart,
    deSchoolsPart,
    deSpecialDistrictsPart,
    deCourtsPart,
    dePartyPart,
  ],
});
