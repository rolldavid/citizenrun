// The South Carolina special-district offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** Greenville County Soil Conservation District's three elected commissioners (48-9-1220). */
export const GREENVILLE_COMMISSIONERS: FixtureOffice = {
  templateKey: 'soil-water-conservation-district-commissioners',
  officeTypeId: 'soil-water-conservation-board',
  jurisdictionKind: 'special_district',
  schedule: 'sc_district_swcd',
  trackSet: 'sc_district_nonpartisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: 0,
  population: null,
};
