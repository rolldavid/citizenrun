// Alabama's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of Ala. Code § 1-3-8 from the statewide
// family. No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { alCountiesPart } from './al/counties.ts';
import { alCourtsPart } from './al/courts.ts';
import { alHolidays } from './al/holidays.ts';
import { alMunicipalPart } from './al/municipal.ts';
import { alPartyPart } from './al/party.ts';
import { alSchoolsPart } from './al/schools.ts';
import { alSpecialDistrictsPart } from './al/special-districts.ts';
import { alStatewidePart } from './al/statewide.ts';

export const alRules: StateRules = composeStateRules({
  state: 'AL',
  holidays: alHolidays,
  parts: [
    alStatewidePart,
    alCountiesPart,
    alMunicipalPart,
    alSchoolsPart,
    alSpecialDistrictsPart,
    alCourtsPart,
    alPartyPart,
  ],
});
