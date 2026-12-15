// Florida's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the statewide family's holidays (the legal holidays of s. 683.01,
// F.S.). No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { flCountiesPart } from './fl/counties.ts';
import { flCourtsPart } from './fl/courts.ts';
import { flHolidays } from './fl/holidays.ts';
import { flMunicipalPart } from './fl/municipal.ts';
import { flPartyPart } from './fl/party.ts';
import { flSchoolsPart } from './fl/schools.ts';
import { flSpecialDistrictsPart } from './fl/special-districts.ts';
import { flStatewidePart } from './fl/statewide.ts';

export const flRules: StateRules = composeStateRules({
  state: 'FL',
  holidays: flHolidays,
  parts: [
    flStatewidePart,
    flCountiesPart,
    flMunicipalPart,
    flSchoolsPart,
    flSpecialDistrictsPart,
    flCourtsPart,
    flPartyPart,
  ],
});
