// The Minnesota special-district offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A soil and water conservation district supervisor, filing with the county auditor. */
export const SWCD_SUPERVISOR: FixtureOffice = {
  templateKey: 'swcd-supervisors',
  officeTypeId: 'soil-water-conservation-board',
  jurisdictionKind: 'special_district',
  schedule: 'mn_district_swcd',
  trackSet: 'mn_district_county_filing',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: null,
  payAnnualCents: null,
  population: null,
};

/** A Three Rivers Park District commissioner of an odd-numbered district. */
export const THREE_RIVERS_DISTRICT_1: FixtureOffice = {
  templateKey: 'three-rivers-commissioner-district-1',
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'special_district',
  schedule: 'mn_district_three_rivers',
  trackSet: 'mn_district_county_filing',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** A Three Rivers Park District commissioner of an even-numbered district. */
export const THREE_RIVERS_DISTRICT_2: FixtureOffice = {
  ...THREE_RIVERS_DISTRICT_1,
  templateKey: 'three-rivers-commissioner-district-2',
};
