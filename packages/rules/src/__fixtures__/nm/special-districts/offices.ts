// The New Mexico special-district offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A water and sanitation district's elected directors (73-21-14, 73-21-15). */
export const WATER_AND_SANITATION_DIRECTORS: FixtureOffice = {
  templateKey: 'water-and-sanitation-district-directors',
  officeTypeId: 'water-district-board',
  jurisdictionKind: 'special_district',
  schedule: 'nm_district_local',
  trackSet: 'nm_district_local',
  termYears: 6,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** The Southern Sandoval County Arroyo Flood Control Authority's directors, nominated by petition (72-19-11). */
export const SSCAFCA_DIRECTORS: FixtureOffice = {
  templateKey: 'sscafca-directors',
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'special_district',
  schedule: 'nm_district_local',
  trackSet: 'nm_district_flood_petition',
  termYears: 6,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: 0,
  population: null,
};

/** The Albuquerque Metropolitan Arroyo Flood Control Authority's directors, by district (72-16-10, 72-16-11). */
export const AMAFCA_DIRECTORS: FixtureOffice = {
  templateKey: 'amafca-directors',
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'special_district',
  schedule: 'nm_district_local',
  trackSet: 'nm_district_flood_petition',
  termYears: 6,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: 0,
  population: null,
};

/** A soil and water conservation district's supervisors (73-20-37). */
export const CONSERVATION_SUPERVISORS: FixtureOffice = {
  templateKey: 'soil-and-water-conservation-district-supervisors',
  officeTypeId: 'soil-water-conservation-board',
  jurisdictionKind: 'special_district',
  schedule: 'nm_district_local',
  trackSet: 'nm_district_local',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: 0,
  population: null,
};
