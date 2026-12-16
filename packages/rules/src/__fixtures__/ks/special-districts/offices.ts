// The Kansas special-district offices the family's fixtures and tests run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** Water District No. 1 of Johnson County's board: seven members, four-year terms. */
export const WATER_ONE_BOARD: FixtureOffice = {
  templateKey: 'johnson-county-water-district-board',
  officeTypeId: 'water-district-board',
  jurisdictionKind: 'special_district',
  schedule: 'ks_district_water_one',
  trackSet: 'ks_district_water_one',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: '20091',
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** A conservation district's five supervisors, elected at the annual meeting. */
export const CONSERVATION_SUPERVISORS: FixtureOffice = {
  templateKey: 'conservation-district-supervisors',
  officeTypeId: 'soil-water-conservation-board',
  jurisdictionKind: 'special_district',
  schedule: 'ks_district_conservation_meeting',
  trackSet: 'ks_district_meeting',
  termYears: 3,
  staggerGroup: null,
  countyGeoid: '20091',
  partisan: null,
  payAnnualCents: 0,
  population: null,
};

/** A cemetery district's five directors, elected at the annual meeting. */
export const CEMETERY_DIRECTORS: FixtureOffice = {
  templateKey: 'cemetery-district-directors',
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'special_district',
  schedule: 'ks_district_cemetery_meeting',
  trackSet: 'ks_district_meeting',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: '20091',
  partisan: null,
  payAnnualCents: null,
  population: null,
};
