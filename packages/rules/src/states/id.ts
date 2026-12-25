// Idaho's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of Idaho Code § 73-108 from the statewide
// family. No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { idCountiesPart } from './id/counties.ts';
import { idCourtsPart } from './id/courts.ts';
import { idHolidays } from './id/holidays.ts';
import { idNoFilerOutcome } from './id/holdover.ts';
import { idMunicipalPart } from './id/municipal.ts';
import { idPartyPart } from './id/party.ts';
import { idSchoolsPart } from './id/schools.ts';
import { idSpecialDistrictsPart } from './id/special-districts.ts';
import { idStatewidePart } from './id/statewide.ts';

export const idRules: StateRules = composeStateRules({
  state: 'ID',
  holidays: idHolidays,
  parts: [
    idStatewidePart,
    idCountiesPart,
    idMunicipalPart,
    idSchoolsPart,
    idSpecialDistrictsPart,
    idCourtsPart,
    idPartyPart,
  ],
  noFilerOutcome: idNoFilerOutcome,
});
