// Montana's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of MCA 1-1-216 from the statewide family. No
// base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { mtCountiesPart } from './mt/counties.ts';
import { mtCourtsPart } from './mt/courts.ts';
import { mtHolidays } from './mt/holidays.ts';
import { mtMunicipalPart } from './mt/municipal.ts';
import { mtPartyPart } from './mt/party.ts';
import { mtSchoolsPart } from './mt/schools.ts';
import { mtSpecialDistrictsPart } from './mt/special-districts.ts';
import { mtStatewidePart } from './mt/statewide.ts';

export const mtRules: StateRules = composeStateRules({
  state: 'MT',
  holidays: mtHolidays,
  parts: [
    mtStatewidePart,
    mtCountiesPart,
    mtMunicipalPart,
    mtSchoolsPart,
    mtSpecialDistrictsPart,
    mtCourtsPart,
    mtPartyPart,
  ],
});
