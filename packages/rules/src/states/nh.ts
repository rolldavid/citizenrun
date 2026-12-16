// New Hampshire's deadline rules (PIPE-rules-api; D-950, D-951): the rules parts of the seven office
// families composed in the family order (statewide, counties, municipal, schools, special
// districts, courts, party), with the statewide family's holidays (the legal holidays of RSA 288:1,
// observed on the Monday after a Sunday by RSA 288:2, applied by RSA 652:18, II). No base module:
// every schedule and track set belongs to one family's part.
import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { nhCountiesPart } from './nh/counties.ts';
import { nhCourtsPart } from './nh/courts.ts';
import { nhHolidays } from './nh/holidays.ts';
import { nhMunicipalPart } from './nh/municipal.ts';
import { nhPartyPart } from './nh/party.ts';
import { nhSchoolsPart } from './nh/schools.ts';
import { nhSpecialDistrictsPart } from './nh/special-districts.ts';
import { nhStatewidePart } from './nh/statewide.ts';

export const nhRules: StateRules = composeStateRules({
  state: 'NH',
  holidays: nhHolidays,
  parts: [
    nhStatewidePart,
    nhCountiesPart,
    nhMunicipalPart,
    nhSchoolsPart,
    nhSpecialDistrictsPart,
    nhCourtsPart,
    nhPartyPart,
  ],
});
