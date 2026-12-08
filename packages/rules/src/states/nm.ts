// New Mexico's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of NMSA 1978, 12-5-2 and 12-5-3 from the
// statewide family. No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { nmCountiesPart } from './nm/counties.ts';
import { nmCourtsPart } from './nm/courts.ts';
import { nmHolidays } from './nm/holidays.ts';
import { nmMunicipalPart } from './nm/municipal.ts';
import { nmPartyPart } from './nm/party.ts';
import { nmSchoolsPart } from './nm/schools.ts';
import { nmSpecialDistrictsPart } from './nm/special-districts.ts';
import { nmStatewidePart } from './nm/statewide.ts';

export const nmRules: StateRules = composeStateRules({
  state: 'NM',
  holidays: nmHolidays,
  parts: [
    nmStatewidePart,
    nmCountiesPart,
    nmMunicipalPart,
    nmSchoolsPart,
    nmSpecialDistrictsPart,
    nmCourtsPart,
    nmPartyPart,
  ],
});
