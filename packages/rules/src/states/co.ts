// Colorado's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of C.R.S. 24-11-101 from the statewide family.
// No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { coCountiesPart } from './co/counties.ts';
import { coCourtsPart } from './co/courts.ts';
import { coHolidays } from './co/holidays.ts';
import { coMunicipalPart } from './co/municipal.ts';
import { coPartyPart } from './co/party.ts';
import { coSchoolsPart } from './co/schools.ts';
import { coSpecialDistrictsPart } from './co/special-districts.ts';
import { coStatewidePart } from './co/statewide.ts';

export const coRules: StateRules = composeStateRules({
  state: 'CO',
  holidays: coHolidays,
  parts: [
    coStatewidePart,
    coCountiesPart,
    coMunicipalPart,
    coSchoolsPart,
    coSpecialDistrictsPart,
    coCourtsPart,
    coPartyPart,
  ],
});
