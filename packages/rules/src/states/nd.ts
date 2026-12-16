// North Dakota's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the statewide family's holidays (N.D.C.C. 1-03-01, 1-03-02 and
// 1-03-02.1, off which 1-03-05 moves an act appointed for a Saturday or a holiday). No base module:
// every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { ndCountiesPart } from './nd/counties.ts';
import { ndCourtsPart } from './nd/courts.ts';
import { ndHolidays } from './nd/holidays.ts';
import { ndMunicipalPart } from './nd/municipal.ts';
import { ndPartyPart } from './nd/party.ts';
import { ndSchoolsPart } from './nd/schools.ts';
import { ndSpecialDistrictsPart } from './nd/special-districts.ts';
import { ndStatewidePart } from './nd/statewide.ts';

export const ndRules: StateRules = composeStateRules({
  state: 'ND',
  holidays: ndHolidays,
  parts: [
    ndStatewidePart,
    ndCountiesPart,
    ndMunicipalPart,
    ndSchoolsPart,
    ndSpecialDistrictsPart,
    ndCourtsPart,
    ndPartyPart,
  ],
});
