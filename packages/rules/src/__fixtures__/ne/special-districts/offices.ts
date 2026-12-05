// The Nebraska special-district offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A local hospital district director: elected at the statewide primary on the nonpartisan ballot (32-550). */
export const HOSPITAL_DISTRICT_DIRECTOR: FixtureOffice = {
  templateKey: 'hospital-district-directors',
  officeTypeId: 'hospital-district-board',
  jurisdictionKind: 'special_district',
  schedule: 'ne_district_statewide_primary',
  trackSet: 'ne_district_nonpartisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** A metropolitan utilities district director: nominated at the statewide primary, elected at the general (32-540). */
export const METROPOLITAN_UTILITIES_DIRECTOR: FixtureOffice = {
  templateKey: 'metropolitan-utilities-directors',
  officeTypeId: 'water-district-board',
  jurisdictionKind: 'special_district',
  schedule: 'ne_district_primary_general',
  trackSet: 'ne_district_nonpartisan',
  termYears: 6,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};
