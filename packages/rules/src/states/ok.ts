// Oklahoma's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the statewide family's holidays (the holidays of 25 O.S.
// § 82.1(A), off which 26 O.S. §§ 1-106 and 3-101(C) move an election event or a filing day). No
// base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { okCountiesPart } from './ok/counties.ts';
import { okCourtsPart } from './ok/courts.ts';
import { okHolidays } from './ok/holidays.ts';
import { okMunicipalPart } from './ok/municipal.ts';
import { okPartyPart } from './ok/party.ts';
import { okSchoolsPart } from './ok/schools.ts';
import { okSpecialDistrictsPart } from './ok/special-districts.ts';
import { okStatewidePart } from './ok/statewide.ts';

export const okRules: StateRules = composeStateRules({
  state: 'OK',
  holidays: okHolidays,
  parts: [
    okStatewidePart,
    okCountiesPart,
    okMunicipalPart,
    okSchoolsPart,
    okSpecialDistrictsPart,
    okCourtsPart,
    okPartyPart,
  ],
});
