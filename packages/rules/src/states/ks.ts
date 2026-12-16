// Kansas's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the statewide family's holidays (the legal holidays of K.S.A.
// 35-107(a)). No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { ksCountiesPart } from './ks/counties.ts';
import { ksCourtsPart } from './ks/courts.ts';
import { ksHolidays } from './ks/holidays.ts';
import { ksMunicipalPart } from './ks/municipal.ts';
import { ksPartyPart } from './ks/party.ts';
import { ksSchoolsPart } from './ks/schools.ts';
import { ksSpecialDistrictsPart } from './ks/special-districts.ts';
import { ksStatewidePart } from './ks/statewide.ts';

export const ksRules: StateRules = composeStateRules({
  state: 'KS',
  holidays: ksHolidays,
  parts: [
    ksStatewidePart,
    ksCountiesPart,
    ksMunicipalPart,
    ksSchoolsPart,
    ksSpecialDistrictsPart,
    ksCourtsPart,
    ksPartyPart,
  ],
});
