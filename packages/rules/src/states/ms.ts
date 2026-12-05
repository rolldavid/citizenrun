// Mississippi's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of Miss. Code Ann. 3-3-7(1) from the statewide
// family. No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { msCountiesPart } from './ms/counties.ts';
import { msCourtsPart } from './ms/courts.ts';
import { msHolidays } from './ms/holidays.ts';
import { msMunicipalPart } from './ms/municipal.ts';
import { msPartyPart } from './ms/party.ts';
import { msSchoolsPart } from './ms/schools.ts';
import { msSpecialDistrictsPart } from './ms/special-districts.ts';
import { msStatewidePart } from './ms/statewide.ts';

export const msRules: StateRules = composeStateRules({
  state: 'MS',
  holidays: msHolidays,
  parts: [
    msStatewidePart,
    msCountiesPart,
    msMunicipalPart,
    msSchoolsPart,
    msSpecialDistrictsPart,
    msCourtsPart,
    msPartyPart,
  ],
});
