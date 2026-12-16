// Wisconsin's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the statewide family's holidays (the legal holidays of Wis.
// Stat. 995.20, which 990.001(4) names). No base module: every schedule and track set belongs to
// one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { wiCountiesPart } from './wi/counties.ts';
import { wiCourtsPart } from './wi/courts.ts';
import { wiHolidays } from './wi/holidays.ts';
import { wiMunicipalPart } from './wi/municipal.ts';
import { wiPartyPart } from './wi/party.ts';
import { wiSchoolsPart } from './wi/schools.ts';
import { wiSpecialDistrictsPart } from './wi/special-districts.ts';
import { wiStatewidePart } from './wi/statewide.ts';

export const wiRules: StateRules = composeStateRules({
  state: 'WI',
  holidays: wiHolidays,
  parts: [
    wiStatewidePart,
    wiCountiesPart,
    wiMunicipalPart,
    wiSchoolsPart,
    wiSpecialDistrictsPart,
    wiCourtsPart,
    wiPartyPart,
  ],
});
