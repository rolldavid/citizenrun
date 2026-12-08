// Massachusetts's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven
// office families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of M.G.L. c. 4, § 7 from the statewide family.
// No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { maCountiesPart } from './ma/counties.ts';
import { maCourtsPart } from './ma/courts.ts';
import { maHolidays } from './ma/holidays.ts';
import { maMunicipalPart } from './ma/municipal.ts';
import { maPartyPart } from './ma/party.ts';
import { maSchoolsPart } from './ma/schools.ts';
import { maSpecialDistrictsPart } from './ma/special-districts.ts';
import { maStatewidePart } from './ma/statewide.ts';

export const maRules: StateRules = composeStateRules({
  state: 'MA',
  holidays: maHolidays,
  parts: [
    maStatewidePart,
    maCountiesPart,
    maMunicipalPart,
    maSchoolsPart,
    maSpecialDistrictsPart,
    maCourtsPart,
    maPartyPart,
  ],
});
