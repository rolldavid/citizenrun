// The New York special-district offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A fire district commissioner: elected at the annual election in December (Town Law § 175(1)). */
export const FIRE_COMMISSIONER: FixtureOffice = {
  templateKey: 'fire-district-commissioners',
  officeTypeId: 'fire-district-board',
  jurisdictionKind: 'special_district',
  schedule: 'ny_district_fire',
  trackSet: 'ny_district_fire',
  termYears: 5,
  staggerGroup: null,
  countyGeoid: null,
  partisan: null,
  payAnnualCents: 0,
  population: null,
};
