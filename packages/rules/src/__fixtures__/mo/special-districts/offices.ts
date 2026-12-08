// The Missouri special-district offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A public water supply district's five directors (247.060), filing in 115.127.5's window. */
export const WATER_SUPPLY_DIRECTORS: FixtureOffice = {
  templateKey: 'public-water-supply-district-directors',
  officeTypeId: 'water-district-board',
  jurisdictionKind: 'special_district',
  schedule: 'mo_district_april',
  trackSet: 'mo_district_nonpartisan',
  termYears: 3,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** A hospital district's six directors (206.090), filing with the board's secretary. */
export const HOSPITAL_DIRECTORS: FixtureOffice = {
  templateKey: 'hospital-district-directors',
  officeTypeId: 'hospital-district-board',
  jurisdictionKind: 'special_district',
  schedule: 'mo_district_april',
  trackSet: 'mo_district_hospital',
  termYears: 6,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** An ambulance district's six directors (190.050), filing with the secretary or the county clerk. */
export const AMBULANCE_DIRECTORS: FixtureOffice = {
  templateKey: 'ambulance-district-directors',
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'special_district',
  schedule: 'mo_district_april',
  trackSet: 'mo_district_ambulance',
  termYears: 3,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** A special road district's three commissioners (233.330), filing in 115.127.5's window. */
export const ROAD_COMMISSIONERS: FixtureOffice = {
  templateKey: 'special-road-district-commissioners',
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'special_district',
  schedule: 'mo_district_april',
  trackSet: 'mo_district_nonpartisan',
  termYears: 3,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};
