// Alaska's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the statewide family's holidays (the legal holidays of
// AS 44.12.010). No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { akCountiesPart } from './ak/counties.ts';
import { akCourtsPart } from './ak/courts.ts';
import { akHolidays } from './ak/holidays.ts';
import { akMunicipalPart } from './ak/municipal.ts';
import { akPartyPart } from './ak/party.ts';
import { akSchoolsPart } from './ak/schools.ts';
import { akSpecialDistrictsPart } from './ak/special-districts.ts';
import { akStatewidePart } from './ak/statewide.ts';

export const akRules: StateRules = composeStateRules({
  state: 'AK',
  holidays: akHolidays,
  parts: [
    akStatewidePart,
    akCountiesPart,
    akMunicipalPart,
    akSchoolsPart,
    akSpecialDistrictsPart,
    akCourtsPart,
    akPartyPart,
  ],
});
