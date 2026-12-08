// Missouri's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the public holidays of RSMo 9.010 and the federal observed days
// from the statewide family. No base module: every schedule and track set belongs to one family's
// part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { moCountiesPart } from './mo/counties.ts';
import { moCourtsPart } from './mo/courts.ts';
import { moHolidays } from './mo/holidays.ts';
import { moMunicipalPart } from './mo/municipal.ts';
import { moPartyPart } from './mo/party.ts';
import { moSchoolsPart } from './mo/schools.ts';
import { moSpecialDistrictsPart } from './mo/special-districts.ts';
import { moStatewidePart } from './mo/statewide.ts';

export const moRules: StateRules = composeStateRules({
  state: 'MO',
  holidays: moHolidays,
  parts: [
    moStatewidePart,
    moCountiesPart,
    moMunicipalPart,
    moSchoolsPart,
    moSpecialDistrictsPart,
    moCourtsPart,
    moPartyPart,
  ],
});
