// Arizona's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of A.R.S. 1-301 from the statewide family. No
// base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { azCountiesPart } from './az/counties.ts';
import { azCourtsPart } from './az/courts.ts';
import { azHolidays } from './az/holidays.ts';
import { azMunicipalPart } from './az/municipal.ts';
import { azPartyPart } from './az/party.ts';
import { azSchoolsPart } from './az/schools.ts';
import { azSpecialDistrictsPart } from './az/special-districts.ts';
import { azStatewidePart } from './az/statewide.ts';

export const azRules: StateRules = composeStateRules({
  state: 'AZ',
  holidays: azHolidays,
  parts: [
    azStatewidePart,
    azCountiesPart,
    azMunicipalPart,
    azSchoolsPart,
    azSpecialDistrictsPart,
    azCourtsPart,
    azPartyPart,
  ],
});
