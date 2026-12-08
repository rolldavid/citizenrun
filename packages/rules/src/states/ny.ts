// New York's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the public holidays of General Construction Law § 24 from the
// statewide family. No base module: every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { nyCountiesPart } from './ny/counties.ts';
import { nyCourtsPart } from './ny/courts.ts';
import { nyHolidays } from './ny/holidays.ts';
import { nyMunicipalPart } from './ny/municipal.ts';
import { nyPartyPart } from './ny/party.ts';
import { nySchoolsPart } from './ny/schools.ts';
import { nySpecialDistrictsPart } from './ny/special-districts.ts';
import { nyStatewidePart } from './ny/statewide.ts';

export const nyRules: StateRules = composeStateRules({
  state: 'NY',
  holidays: nyHolidays,
  parts: [
    nyStatewidePart,
    nyCountiesPart,
    nyMunicipalPart,
    nySchoolsPart,
    nySpecialDistrictsPart,
    nyCourtsPart,
    nyPartyPart,
  ],
});
