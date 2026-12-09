// South Carolina's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven
// office families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of S.C. Code § 53-5-10 from the statewide
// family. No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { scCountiesPart } from './sc/counties.ts';
import { scCourtsPart } from './sc/courts.ts';
import { scHolidays } from './sc/holidays.ts';
import { scMunicipalPart } from './sc/municipal.ts';
import { scPartyPart } from './sc/party.ts';
import { scSchoolsPart } from './sc/schools.ts';
import { scSpecialDistrictsPart } from './sc/special-districts.ts';
import { scStatewidePart } from './sc/statewide.ts';

export const scRules: StateRules = composeStateRules({
  state: 'SC',
  holidays: scHolidays,
  parts: [
    scStatewidePart,
    scCountiesPart,
    scMunicipalPart,
    scSchoolsPart,
    scSpecialDistrictsPart,
    scCourtsPart,
    scPartyPart,
  ],
});
