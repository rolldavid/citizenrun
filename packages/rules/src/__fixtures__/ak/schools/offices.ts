// The Alaska school offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A member of the Lower Kuskokwim regional school board: nine seats, staggered three-year terms. */
export const REGIONAL_MEMBER: FixtureOffice = {
  templateKey: 'regional-school-board-lower-kuskokwim',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'ak_school_reaa',
  trackSet: 'ak_school_reaa',
  termYears: 3,
  staggerGroup: null,
  countyGeoid: null,
  partisan: null,
  payAnnualCents: null,
  population: null,
};

/** A member of a borough or city school board on the statute's five-member default. */
export const MUNICIPAL_MEMBER: FixtureOffice = {
  templateKey: 'school-board',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'ak_school_municipal',
  trackSet: 'ak_school_municipal',
  termYears: 3,
  staggerGroup: null,
  countyGeoid: null,
  partisan: null,
  payAnnualCents: null,
  population: null,
};
