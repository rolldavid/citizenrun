// Arkansas's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the statewide family's holidays (the state holidays of Ark. Code
// §§ 1-5-101 to 104 and the federal legal public holidays, as § 7-1-108 reads them). No base
// module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { arCountiesPart } from './ar/counties.ts';
import { arCourtsPart } from './ar/courts.ts';
import { arHolidays } from './ar/holidays.ts';
import { arMunicipalPart } from './ar/municipal.ts';
import { arPartyPart } from './ar/party.ts';
import { arSchoolsPart } from './ar/schools.ts';
import { arSpecialDistrictsPart } from './ar/special-districts.ts';
import { arStatewidePart } from './ar/statewide.ts';

export const arRules: StateRules = composeStateRules({
  state: 'AR',
  holidays: arHolidays,
  parts: [
    arStatewidePart,
    arCountiesPart,
    arMunicipalPart,
    arSchoolsPart,
    arSpecialDistrictsPart,
    arCourtsPart,
    arPartyPart,
  ],
});
