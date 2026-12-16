// Kentucky's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the statewide family's holidays (the legal holidays of KRS 2.110
// and 2.190 and the state offices' closing days of KRS 18A.190). No base module: every schedule
// and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { kyCountiesPart } from './ky/counties.ts';
import { kyCourtsPart } from './ky/courts.ts';
import { kyHolidays } from './ky/holidays.ts';
import { kyMunicipalPart } from './ky/municipal.ts';
import { kyPartyPart } from './ky/party.ts';
import { kySchoolsPart } from './ky/schools.ts';
import { kySpecialDistrictsPart } from './ky/special-districts.ts';
import { kyStatewidePart } from './ky/statewide.ts';

export const kyRules: StateRules = composeStateRules({
  state: 'KY',
  holidays: kyHolidays,
  parts: [
    kyStatewidePart,
    kyCountiesPart,
    kyMunicipalPart,
    kySchoolsPart,
    kySpecialDistrictsPart,
    kyCourtsPart,
    kyPartyPart,
  ],
});
