// South Dakota's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of SDCL 1-5-1 from the statewide family.
// No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { sdCountiesPart } from './sd/counties.ts';
import { sdCourtsPart } from './sd/courts.ts';
import { sdHolidays } from './sd/holidays.ts';
import { sdNoFilerOutcome } from './sd/holdover.ts';
import { sdMunicipalPart } from './sd/municipal.ts';
import { sdPartyPart } from './sd/party.ts';
import { sdSchoolsPart } from './sd/schools.ts';
import { sdSpecialDistrictsPart } from './sd/special-districts.ts';
import { sdStatewidePart } from './sd/statewide.ts';

export const sdRules: StateRules = composeStateRules({
  state: 'SD',
  holidays: sdHolidays,
  parts: [
    sdStatewidePart,
    sdCountiesPart,
    sdMunicipalPart,
    sdSchoolsPart,
    sdSpecialDistrictsPart,
    sdCourtsPart,
    sdPartyPart,
  ],
  noFilerOutcome: sdNoFilerOutcome,
});
