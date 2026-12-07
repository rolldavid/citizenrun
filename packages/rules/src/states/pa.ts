// Pennsylvania's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of the statewide family. No base module: every
// schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { paCountiesPart } from './pa/counties.ts';
import { paCourtsPart } from './pa/courts.ts';
import { paHolidays } from './pa/holidays.ts';
import { paMunicipalPart } from './pa/municipal.ts';
import { paPartyPart } from './pa/party.ts';
import { paSchoolsPart } from './pa/schools.ts';
import { paSpecialDistrictsPart } from './pa/special-districts.ts';
import { paStatewidePart } from './pa/statewide.ts';

export const paRules: StateRules = composeStateRules({
  state: 'PA',
  holidays: paHolidays,
  parts: [
    paStatewidePart,
    paCountiesPart,
    paMunicipalPart,
    paSchoolsPart,
    paSpecialDistrictsPart,
    paCourtsPart,
    paPartyPart,
  ],
});
