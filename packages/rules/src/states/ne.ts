// Nebraska's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of Neb. Rev. Stat. 25-2221 from the statewide
// family. No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { neCountiesPart } from './ne/counties.ts';
import { neCourtsPart } from './ne/courts.ts';
import { neHolidays } from './ne/holidays.ts';
import { neMunicipalPart } from './ne/municipal.ts';
import { nePartyPart } from './ne/party.ts';
import { neSchoolsPart } from './ne/schools.ts';
import { neSpecialDistrictsPart } from './ne/special-districts.ts';
import { neStatewidePart } from './ne/statewide.ts';

export const neRules: StateRules = composeStateRules({
  state: 'NE',
  holidays: neHolidays,
  parts: [
    neStatewidePart,
    neCountiesPart,
    neMunicipalPart,
    neSchoolsPart,
    neSpecialDistrictsPart,
    neCourtsPart,
    nePartyPart,
  ],
});
