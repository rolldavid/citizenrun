// West Virginia's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of W. Va. Code § 2-2-1 from the statewide
// family. No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { wvCountiesPart } from './wv/counties.ts';
import { wvCourtsPart } from './wv/courts.ts';
import { wvHolidays } from './wv/holidays.ts';
import { wvMunicipalPart } from './wv/municipal.ts';
import { wvPartyPart } from './wv/party.ts';
import { wvSchoolsPart } from './wv/schools.ts';
import { wvSpecialDistrictsPart } from './wv/special-districts.ts';
import { wvStatewidePart } from './wv/statewide.ts';

export const wvRules: StateRules = composeStateRules({
  state: 'WV',
  holidays: wvHolidays,
  parts: [
    wvStatewidePart,
    wvCountiesPart,
    wvMunicipalPart,
    wvSchoolsPart,
    wvSpecialDistrictsPart,
    wvCourtsPart,
    wvPartyPart,
  ],
});
