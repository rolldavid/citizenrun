// Maine's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of 4 M.R.S. 1051 from the statewide family.
// No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { meCountiesPart } from './me/counties.ts';
import { meCourtsPart } from './me/courts.ts';
import { meHolidays } from './me/holidays.ts';
import { meMunicipalPart } from './me/municipal.ts';
import { mePartyPart } from './me/party.ts';
import { meSchoolsPart } from './me/schools.ts';
import { meSpecialDistrictsPart } from './me/special-districts.ts';
import { meStatewidePart } from './me/statewide.ts';

export const meRules: StateRules = composeStateRules({
  state: 'ME',
  holidays: meHolidays,
  parts: [
    meStatewidePart,
    meCountiesPart,
    meMunicipalPart,
    meSchoolsPart,
    meSpecialDistrictsPart,
    meCourtsPart,
    mePartyPart,
  ],
});
