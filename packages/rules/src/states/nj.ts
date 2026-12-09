// New Jersey's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of R.S.36:1-1 from the statewide family. No
// base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { njCountiesPart } from './nj/counties.ts';
import { njCourtsPart } from './nj/courts.ts';
import { njHolidays } from './nj/holidays.ts';
import { njMunicipalPart } from './nj/municipal.ts';
import { njPartyPart } from './nj/party.ts';
import { njSchoolsPart } from './nj/schools.ts';
import { njSpecialDistrictsPart } from './nj/special-districts.ts';
import { njStatewidePart } from './nj/statewide.ts';

export const njRules: StateRules = composeStateRules({
  state: 'NJ',
  holidays: njHolidays,
  parts: [
    njStatewidePart,
    njCountiesPart,
    njMunicipalPart,
    njSchoolsPart,
    njSpecialDistrictsPart,
    njCourtsPart,
    njPartyPart,
  ],
});
