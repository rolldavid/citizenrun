import { composeStateRules } from '../compose.ts';
import type { StateRules } from '../types.ts';
import { riCountiesPart } from './ri/counties.ts';
import { riCourtsPart } from './ri/courts.ts';
import { riHolidays } from './ri/holidays.ts';
import { riMunicipalPart } from './ri/municipal.ts';
import { riPartyPart } from './ri/party.ts';
import { riSchoolsPart } from './ri/schools.ts';
import { riSpecialDistrictsPart } from './ri/special-districts.ts';
import { riStatewidePart } from './ri/statewide.ts';

export const riRules: StateRules = composeStateRules({
  state: 'RI',
  holidays: riHolidays,
  parts: [
    riStatewidePart,
    riCountiesPart,
    riMunicipalPart,
    riSchoolsPart,
    riSpecialDistrictsPart,
    riCourtsPart,
    riPartyPart,
  ],
});
