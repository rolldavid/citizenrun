// The Iowa special-district offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A soil and water conservation district's five commissioners (161A.5). */
export const SWCD_COMMISSIONERS: FixtureOffice = {
  templateKey: 'soil-and-water-conservation-district-commissioners',
  officeTypeId: 'soil-water-conservation-board',
  jurisdictionKind: 'special_district',
  schedule: 'ia_district_general',
  trackSet: 'ia_district_swcd',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: 0,
  population: null,
};

/** A county agricultural extension council's nine members (176A.5). */
export const EXTENSION_COUNCIL: FixtureOffice = {
  templateKey: 'county-agricultural-extension-council',
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'county',
  schedule: 'ia_district_general',
  trackSet: 'ia_district_extension',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** A county public hospital's trustees (347.9, 347.25): the board's size is set per hospital. */
export const HOSPITAL_TRUSTEES: FixtureOffice = {
  templateKey: 'county-public-hospital-trustees',
  officeTypeId: 'hospital-district-board',
  jurisdictionKind: 'county',
  schedule: 'ia_district_general',
  trackSet: 'ia_district_hospital',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};
