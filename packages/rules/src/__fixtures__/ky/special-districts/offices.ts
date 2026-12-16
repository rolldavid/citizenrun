// The Kentucky special-district office the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A soil and water conservation district's seven supervisors (262.200, 262.240). */
export const SWCD_SUPERVISORS: FixtureOffice = {
  templateKey: 'conservation-district-supervisors',
  officeTypeId: 'soil-water-conservation-board',
  jurisdictionKind: 'special_district',
  schedule: 'ky_district_swcd',
  trackSet: 'ky_district_swcd',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: null,
  payAnnualCents: null,
  population: null,
};
