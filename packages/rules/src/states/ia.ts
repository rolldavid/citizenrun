// Iowa's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the holidays of Iowa Code 4.1(34) from the statewide family. No
// base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { iaCountiesPart } from './ia/counties.ts';
import { iaCourtsPart } from './ia/courts.ts';
import { iaHolidays } from './ia/holidays.ts';
import { iaMunicipalPart } from './ia/municipal.ts';
import { iaPartyPart } from './ia/party.ts';
import { iaSchoolsPart } from './ia/schools.ts';
import { iaSpecialDistrictsPart } from './ia/special-districts.ts';
import { iaStatewidePart } from './ia/statewide.ts';

export const iaRules: StateRules = composeStateRules({
  state: 'IA',
  holidays: iaHolidays,
  parts: [
    iaStatewidePart,
    iaCountiesPart,
    iaMunicipalPart,
    iaSchoolsPart,
    iaSpecialDistrictsPart,
    iaCourtsPart,
    iaPartyPart,
  ],
});
