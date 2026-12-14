// Oregon's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of ORS 187.010 from the statewide family. No
// base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { orCountiesPart } from './or/counties.ts';
import { orCourtsPart } from './or/courts.ts';
import { orHolidays } from './or/holidays.ts';
import { orMunicipalPart } from './or/municipal.ts';
import { orPartyPart } from './or/party.ts';
import { orSchoolsPart } from './or/schools.ts';
import { orSpecialDistrictsPart } from './or/special-districts.ts';
import { orStatewidePart } from './or/statewide.ts';

export const orRules: StateRules = composeStateRules({
  state: 'OR',
  holidays: orHolidays,
  parts: [
    orStatewidePart,
    orCountiesPart,
    orMunicipalPart,
    orSchoolsPart,
    orSpecialDistrictsPart,
    orCourtsPart,
    orPartyPart,
  ],
});
