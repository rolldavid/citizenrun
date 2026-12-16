// Wyoming's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the statewide family's holidays (the legal holidays of
// W.S. 8-4-101). No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { wyCountiesPart } from './wy/counties.ts';
import { wyCourtsPart } from './wy/courts.ts';
import { wyHolidays } from './wy/holidays.ts';
import { wyMunicipalPart } from './wy/municipal.ts';
import { wyPartyPart } from './wy/party.ts';
import { wySchoolsPart } from './wy/schools.ts';
import { wySpecialDistrictsPart } from './wy/special-districts.ts';
import { wyStatewidePart } from './wy/statewide.ts';

export const wyRules: StateRules = composeStateRules({
  state: 'WY',
  holidays: wyHolidays,
  parts: [
    wyStatewidePart,
    wyCountiesPart,
    wyMunicipalPart,
    wySchoolsPart,
    wySpecialDistrictsPart,
    wyCourtsPart,
    wyPartyPart,
  ],
});
