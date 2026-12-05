// Utah's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of Utah Code 63G-1-301 from the statewide
// family. No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { utCountiesPart } from './ut/counties.ts';
import { utCourtsPart } from './ut/courts.ts';
import { utHolidays } from './ut/holidays.ts';
import { utMunicipalPart } from './ut/municipal.ts';
import { utPartyPart } from './ut/party.ts';
import { utSchoolsPart } from './ut/schools.ts';
import { utSpecialDistrictsPart } from './ut/special-districts.ts';
import { utStatewidePart } from './ut/statewide.ts';

export const utRules: StateRules = composeStateRules({
  state: 'UT',
  holidays: utHolidays,
  parts: [
    utStatewidePart,
    utCountiesPart,
    utMunicipalPart,
    utSchoolsPart,
    utSpecialDistrictsPart,
    utCourtsPart,
    utPartyPart,
  ],
});
