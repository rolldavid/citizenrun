// Nevada's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of NRS 236.015 from the statewide family. No
// base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { nvCountiesPart } from './nv/counties.ts';
import { nvCourtsPart } from './nv/courts.ts';
import { nvHolidays } from './nv/holidays.ts';
import { nvMunicipalPart } from './nv/municipal.ts';
import { nvPartyPart } from './nv/party.ts';
import { nvSchoolsPart } from './nv/schools.ts';
import { nvSpecialDistrictsPart } from './nv/special-districts.ts';
import { nvStatewidePart } from './nv/statewide.ts';

export const nvRules: StateRules = composeStateRules({
  state: 'NV',
  holidays: nvHolidays,
  parts: [
    nvStatewidePart,
    nvCountiesPart,
    nvMunicipalPart,
    nvSchoolsPart,
    nvSpecialDistrictsPart,
    nvCourtsPart,
    nvPartyPart,
  ],
});
