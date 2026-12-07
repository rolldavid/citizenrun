// The Montana special-district offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A rural fire district trustee: elected at the special purpose district election in May (7-33-2106). */
export const FIRE_DISTRICT_TRUSTEE: FixtureOffice = {
  templateKey: 'rural-fire-district-trustees',
  officeTypeId: 'fire-district-board',
  jurisdictionKind: 'special_district',
  schedule: 'mt_district_may',
  trackSet: 'mt_district_may',
  termYears: 3,
  staggerGroup: null,
  countyGeoid: null,
  partisan: null,
  payAnnualCents: null,
  population: null,
};

/** A county water and/or sewer district director: elected at the same May election (7-13-2222). */
export const WATER_SEWER_DIRECTOR: FixtureOffice = {
  templateKey: 'county-water-sewer-district-directors',
  officeTypeId: 'water-district-board',
  jurisdictionKind: 'special_district',
  schedule: 'mt_district_may',
  trackSet: 'mt_district_may',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: null,
  payAnnualCents: null,
  population: null,
};

/** A resort area district director: elected at the same May election (7-6-1544). */
export const RESORT_AREA_DIRECTOR: FixtureOffice = {
  templateKey: 'resort-area-district-directors',
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'special_district',
  schedule: 'mt_district_may',
  trackSet: 'mt_district_may',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: null,
  payAnnualCents: null,
  population: null,
};

/** A conservation district supervisor: elected at the general election of each even year (76-15-304). */
export const CONSERVATION_SUPERVISOR: FixtureOffice = {
  templateKey: 'conservation-district-supervisors',
  officeTypeId: 'soil-water-conservation-board',
  jurisdictionKind: 'special_district',
  schedule: 'mt_district_conservation',
  trackSet: 'mt_district_conservation',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: null,
  payAnnualCents: null,
  population: null,
};
