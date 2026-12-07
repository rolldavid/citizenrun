// The Montana school and education offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A trustee of a second-class district, elected at the regular school election each May. */
export const TRUSTEE: FixtureOffice = {
  templateKey: 'second-class-school-board',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'mt_school_trustee',
  trackSet: 'mt_school_trustee',
  termYears: 3,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: 0,
  population: null,
};

/** The county superintendent of schools of Sweet Grass County, a partisan county office. */
export const COUNTY_SUPERINTENDENT: FixtureOffice = {
  templateKey: 'county-superintendent-of-schools',
  officeTypeId: 'school-superintendent',
  jurisdictionKind: 'county',
  schedule: 'mt_school_partisan',
  trackSet: 'mt_school_partisan',
  termYears: 4,
  staggerGroup: 'A',
  countyGeoid: '30097',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
