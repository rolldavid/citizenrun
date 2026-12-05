// The South Dakota special-district office the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A conservation district supervisor: elected on the nonpartisan ballot at the general election (38-8-39). */
export const CONSERVATION_DISTRICT_SUPERVISOR: FixtureOffice = {
  templateKey: 'conservation-district-supervisors',
  officeTypeId: 'soil-water-conservation-board',
  jurisdictionKind: 'special_district',
  schedule: 'sd_district_general',
  trackSet: 'sd_district_conservation',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};
