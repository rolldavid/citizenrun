// The New Jersey special-district offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A fire district commissioner: elected at the annual election in February (N.J.S.A. 40A:14-72). */
export const FIRE_COMMISSIONER: FixtureOffice = {
  templateKey: 'fire-district-commissioners',
  officeTypeId: 'fire-district-board',
  jurisdictionKind: 'special_district',
  schedule: 'nj_district_fire',
  trackSet: 'nj_district_fire',
  termYears: 3,
  staggerGroup: null,
  countyGeoid: null,
  partisan: null,
  payAnnualCents: null,
  population: null,
};
