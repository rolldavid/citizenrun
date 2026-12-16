// Connecticut's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the statewide family's holidays (the legal holidays of
// Conn. Gen. Stat. § 1-4, applied by § 9-2). No base module: every schedule and track set belongs
// to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { ctCountiesPart } from './ct/counties.ts';
import { ctCourtsPart } from './ct/courts.ts';
import { ctHolidays } from './ct/holidays.ts';
import { ctMunicipalPart } from './ct/municipal.ts';
import { ctPartyPart } from './ct/party.ts';
import { ctSchoolsPart } from './ct/schools.ts';
import { ctSpecialDistrictsPart } from './ct/special-districts.ts';
import { ctStatewidePart } from './ct/statewide.ts';

export const ctRules: StateRules = composeStateRules({
  state: 'CT',
  holidays: ctHolidays,
  parts: [
    ctStatewidePart,
    ctCountiesPart,
    ctMunicipalPart,
    ctSchoolsPart,
    ctSpecialDistrictsPart,
    ctCourtsPart,
    ctPartyPart,
  ],
});
