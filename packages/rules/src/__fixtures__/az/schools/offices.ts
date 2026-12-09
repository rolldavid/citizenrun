// The Arizona school and education offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A school district governing board member, elected at the November general election. */
export const SCHOOL_BOARD: FixtureOffice = {
  templateKey: 'unified-school-board',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'az_school_board',
  trackSet: 'az_school_board',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** The Superintendent of Public Instruction, a partisan state office. */
export const STATE_SUPERINTENDENT: FixtureOffice = {
  templateKey: 'superintendent-of-public-instruction',
  officeTypeId: 'state-education-board',
  jurisdictionKind: 'state',
  schedule: 'az_school_partisan',
  trackSet: 'az_school_partisan',
  termYears: 4,
  staggerGroup: 'A',
  countyGeoid: null,
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** Greenlee County's superintendent of schools, a partisan county office. */
export const COUNTY_SUPERINTENDENT: FixtureOffice = {
  templateKey: 'county-school-superintendent',
  officeTypeId: 'school-superintendent',
  jurisdictionKind: 'county',
  schedule: 'az_school_partisan',
  trackSet: 'az_school_partisan',
  termYears: 4,
  staggerGroup: 'A',
  countyGeoid: '04011',
  partisan: true,
  payAnnualCents: null,
  population: null,
};
