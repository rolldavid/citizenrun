// The Idaho school and education offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A school district trustee of a K-12 district, elected by zone in odd Novembers. */
export const TRUSTEE: FixtureOffice = {
  templateKey: 'school-board',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'id_school_trustee',
  trackSet: 'id_school_trustee',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** A community college district's trustees, elected in even Novembers. */
export const COLLEGE_TRUSTEE: FixtureOffice = {
  templateKey: 'community-college-trustees',
  officeTypeId: 'community-college-board',
  jurisdictionKind: 'school_district',
  schedule: 'id_school_college',
  trackSet: 'id_school_trustee',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** The Superintendent of Public Instruction, a partisan state office. */
export const SUPERINTENDENT: FixtureOffice = {
  templateKey: 'superintendent-of-public-instruction',
  officeTypeId: 'state-education-board',
  jurisdictionKind: 'state',
  schedule: 'id_school_partisan',
  trackSet: 'id_school_partisan',
  termYears: 4,
  staggerGroup: 'A',
  countyGeoid: null,
  partisan: true,
  payAnnualCents: null,
  population: null,
};
