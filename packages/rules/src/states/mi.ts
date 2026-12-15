// Michigan's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the statewide family's holidays (MCL 435.101 and 435.102, off
// which MCL 168.13 moves a thing the election law requires by a day certain). No base module:
// every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { miCountiesPart } from './mi/counties.ts';
import { miCourtsPart } from './mi/courts.ts';
import { miHolidays } from './mi/holidays.ts';
import { miMunicipalPart } from './mi/municipal.ts';
import { miPartyPart } from './mi/party.ts';
import { miSchoolsPart } from './mi/schools.ts';
import { miSpecialDistrictsPart } from './mi/special-districts.ts';
import { miStatewidePart } from './mi/statewide.ts';

export const miRules: StateRules = composeStateRules({
  state: 'MI',
  holidays: miHolidays,
  parts: [
    miStatewidePart,
    miCountiesPart,
    miMunicipalPart,
    miSchoolsPart,
    miSpecialDistrictsPart,
    miCourtsPart,
    miPartyPart,
  ],
});
