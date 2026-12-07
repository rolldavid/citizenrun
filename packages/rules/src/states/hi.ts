// Hawaii's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the state holidays of HRS § 8-1 from the statewide family. No
// base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { hiCountiesPart } from './hi/counties.ts';
import { hiCourtsPart } from './hi/courts.ts';
import { hiHolidays } from './hi/holidays.ts';
import { hiMunicipalPart } from './hi/municipal.ts';
import { hiPartyPart } from './hi/party.ts';
import { hiSchoolsPart } from './hi/schools.ts';
import { hiSpecialDistrictsPart } from './hi/special-districts.ts';
import { hiStatewidePart } from './hi/statewide.ts';

export const hiRules: StateRules = composeStateRules({
  state: 'HI',
  holidays: hiHolidays,
  parts: [
    hiStatewidePart,
    hiCountiesPart,
    hiMunicipalPart,
    hiSchoolsPart,
    hiSpecialDistrictsPart,
    hiCourtsPart,
    hiPartyPart,
  ],
});
