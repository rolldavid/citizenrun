// Maryland's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of General Provisions § 1-111 from the
// statewide family. No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { mdCountiesPart } from './md/counties.ts';
import { mdCourtsPart } from './md/courts.ts';
import { mdHolidays } from './md/holidays.ts';
import { mdMunicipalPart } from './md/municipal.ts';
import { mdPartyPart } from './md/party.ts';
import { mdSchoolsPart } from './md/schools.ts';
import { mdSpecialDistrictsPart } from './md/special-districts.ts';
import { mdStatewidePart } from './md/statewide.ts';

export const mdRules: StateRules = composeStateRules({
  state: 'MD',
  holidays: mdHolidays,
  parts: [
    mdStatewidePart,
    mdCountiesPart,
    mdMunicipalPart,
    mdSchoolsPart,
    mdSpecialDistrictsPart,
    mdCourtsPart,
    mdPartyPart,
  ],
});
