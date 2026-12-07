// Indiana's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of IC 1-1-9 from the statewide family. No
// base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { inCountiesPart } from './in/counties.ts';
import { inCourtsPart } from './in/courts.ts';
import { inHolidays } from './in/holidays.ts';
import { inMunicipalPart } from './in/municipal.ts';
import { inPartyPart } from './in/party.ts';
import { inSchoolsPart } from './in/schools.ts';
import { inSpecialDistrictsPart } from './in/special-districts.ts';
import { inStatewidePart } from './in/statewide.ts';

export const inRules: StateRules = composeStateRules({
  state: 'IN',
  holidays: inHolidays,
  parts: [
    inStatewidePart,
    inCountiesPart,
    inMunicipalPart,
    inSchoolsPart,
    inSpecialDistrictsPart,
    inCourtsPart,
    inPartyPart,
  ],
});
