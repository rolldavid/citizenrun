// Minnesota's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of Minn. Stat. 645.44 from the statewide
// family. No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { mnCountiesPart } from './mn/counties.ts';
import { mnCourtsPart } from './mn/courts.ts';
import { mnHolidays } from './mn/holidays.ts';
import { mnMunicipalPart } from './mn/municipal.ts';
import { mnPartyPart } from './mn/party.ts';
import { mnSchoolsPart } from './mn/schools.ts';
import { mnSpecialDistrictsPart } from './mn/special-districts.ts';
import { mnStatewidePart } from './mn/statewide.ts';

export const mnRules: StateRules = composeStateRules({
  state: 'MN',
  holidays: mnHolidays,
  parts: [
    mnStatewidePart,
    mnCountiesPart,
    mnMunicipalPart,
    mnSchoolsPart,
    mnSpecialDistrictsPart,
    mnCourtsPart,
    mnPartyPart,
  ],
});
