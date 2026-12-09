// Georgia's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the legal holidays of O.C.G.A. § 1-4-1(a)(1) from the statewide
// family. No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { gaCountiesPart } from './ga/counties.ts';
import { gaCourtsPart } from './ga/courts.ts';
import { gaHolidays } from './ga/holidays.ts';
import { gaMunicipalPart } from './ga/municipal.ts';
import { gaPartyPart } from './ga/party.ts';
import { gaSchoolsPart } from './ga/schools.ts';
import { gaSpecialDistrictsPart } from './ga/special-districts.ts';
import { gaStatewidePart } from './ga/statewide.ts';

export const gaRules: StateRules = composeStateRules({
  state: 'GA',
  holidays: gaHolidays,
  parts: [
    gaStatewidePart,
    gaCountiesPart,
    gaMunicipalPart,
    gaSchoolsPart,
    gaSpecialDistrictsPart,
    gaCourtsPart,
    gaPartyPart,
  ],
});
