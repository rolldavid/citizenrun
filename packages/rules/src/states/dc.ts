// The District of Columbia's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the
// seven office families composed in the family order (statewide, counties, municipal, schools,
// special districts, courts, party), with the legal holidays of D.C. Code § 28-2701 from the
// statewide family. No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { dcCountiesPart } from './dc/counties.ts';
import { dcCourtsPart } from './dc/courts.ts';
import { dcHolidays } from './dc/holidays.ts';
import { dcMunicipalPart } from './dc/municipal.ts';
import { dcPartyPart } from './dc/party.ts';
import { dcSchoolsPart } from './dc/schools.ts';
import { dcSpecialDistrictsPart } from './dc/special-districts.ts';
import { dcStatewidePart } from './dc/statewide.ts';

export const dcRules: StateRules = composeStateRules({
  state: 'DC',
  holidays: dcHolidays,
  parts: [
    dcStatewidePart,
    dcCountiesPart,
    dcMunicipalPart,
    dcSchoolsPart,
    dcSpecialDistrictsPart,
    dcCourtsPart,
    dcPartyPart,
  ],
});
