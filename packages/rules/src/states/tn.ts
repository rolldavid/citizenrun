// Tennessee's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of Tenn. Code Ann. 15-1-101 from the statewide
// family. No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { tnCountiesPart } from './tn/counties.ts';
import { tnCourtsPart } from './tn/courts.ts';
import { tnHolidays } from './tn/holidays.ts';
import { tnMunicipalPart } from './tn/municipal.ts';
import { tnPartyPart } from './tn/party.ts';
import { tnSchoolsPart } from './tn/schools.ts';
import { tnSpecialDistrictsPart } from './tn/special-districts.ts';
import { tnStatewidePart } from './tn/statewide.ts';

export const tnRules: StateRules = composeStateRules({
  state: 'TN',
  holidays: tnHolidays,
  parts: [
    tnStatewidePart,
    tnCountiesPart,
    tnMunicipalPart,
    tnSchoolsPart,
    tnSpecialDistrictsPart,
    tnCourtsPart,
    tnPartyPart,
  ],
});
