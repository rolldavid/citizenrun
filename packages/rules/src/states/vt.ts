// Vermont's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the statewide family's holidays (the legal holidays of
// 1 V.S.A. § 371(a)). No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { vtCountiesPart } from './vt/counties.ts';
import { vtCourtsPart } from './vt/courts.ts';
import { vtHolidays } from './vt/holidays.ts';
import { vtMunicipalPart } from './vt/municipal.ts';
import { vtPartyPart } from './vt/party.ts';
import { vtSchoolsPart } from './vt/schools.ts';
import { vtSpecialDistrictsPart } from './vt/special-districts.ts';
import { vtStatewidePart } from './vt/statewide.ts';

export const vtRules: StateRules = composeStateRules({
  state: 'VT',
  holidays: vtHolidays,
  parts: [
    vtStatewidePart,
    vtCountiesPart,
    vtMunicipalPart,
    vtSchoolsPart,
    vtSpecialDistrictsPart,
    vtCourtsPart,
    vtPartyPart,
  ],
});
